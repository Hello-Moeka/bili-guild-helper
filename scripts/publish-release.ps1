param(
  [string]$Changelog = "常规功能优化与问题修复",
  [string]$ReleaseTool = "",
  [string]$ServiceRepoDir = "",
  [string]$DataDir = "",
  [string]$KeyPath = "",
  [string]$PubKeyPath = "",
  [string]$OutDir = "release",
  [string]$PublicUrl = "https://update.srelm.cn",
  [string]$CompatUrl = "https://biliext.srelm.cn",
  [string]$AppId = "bili-guild-helper",
  [string]$FallbackUrl = "",
  [string]$Server = "root@101.132.177.207",
  [string]$RemoteDataDir = "/www/wwwroot/update.srelm.cn/data",
  [string]$Owner = "www:www",
  [string]$ReloadUrl = "",
  [string]$MetricsToken = $env:UPDATE_METRICS_TOKEN,
  [switch]$SkipPack,
  [switch]$SkipDeploy
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$PackScript = Join-Path $PSScriptRoot "pack-release.ps1"
$ManifestPath = Join-Path $RootDir "manifest.json"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

if ([string]::IsNullOrWhiteSpace($ServiceRepoDir)) {
  $ServiceRepoDir = Join-Path (Split-Path -Parent $RootDir) "上海Aliyun在线更新服务"
}

if ([string]::IsNullOrWhiteSpace($ReleaseTool)) {
  if (-not [string]::IsNullOrWhiteSpace($env:SRELM_RELEASE_BIN)) {
    $ReleaseTool = $env:SRELM_RELEASE_BIN
  } else {
    $cmd = Get-Command srelm-release -ErrorAction SilentlyContinue
    if ($cmd) {
      $ReleaseTool = $cmd.Source
    } else {
      $candidate = Join-Path $ServiceRepoDir "bin\srelm-release.exe"
      if (Test-Path $candidate -PathType Leaf) {
        $ReleaseTool = $candidate
      }
    }
  }
}

if ([string]::IsNullOrWhiteSpace($ReleaseTool) -or -not (Test-Path $ReleaseTool -PathType Leaf)) {
  throw "未找到 srelm-release 可执行文件。请通过 -ReleaseTool、`$env:SRELM_RELEASE_BIN 或 PATH 指定，或先在 '$ServiceRepoDir' 执行 .\scripts\build.ps1 编译。"
}

if ([string]::IsNullOrWhiteSpace($DataDir)) {
  if (-not [string]::IsNullOrWhiteSpace($env:SRELM_UPDATE_DATA_DIR)) {
    $DataDir = $env:SRELM_UPDATE_DATA_DIR
  } else {
    $DataDir = Join-Path $ServiceRepoDir "local-data"
  }
}

if ([string]::IsNullOrWhiteSpace($KeyPath)) {
  if (-not [string]::IsNullOrWhiteSpace($env:SRELM_RELEASE_KEY)) {
    $KeyPath = $env:SRELM_RELEASE_KEY
  } else {
    $KeyPath = Join-Path $ServiceRepoDir "keys\srelm-ed25519-2026-01.private.json"
  }
}

if ([string]::IsNullOrWhiteSpace($PubKeyPath)) {
  if (-not [string]::IsNullOrWhiteSpace($env:SRELM_RELEASE_PUBKEY)) {
    $PubKeyPath = $env:SRELM_RELEASE_PUBKEY
  } elseif ($KeyPath -match '\.private\.json$') {
    $guessPub = $KeyPath -replace '\.private\.json$', '.public.json'
    if (Test-Path $guessPub -PathType Leaf) {
      $PubKeyPath = $guessPub
    }
  }
}

if (-not (Test-Path $KeyPath -PathType Leaf)) {
  throw "未找到 Ed25519 私钥文件: $KeyPath`n请先运行: `"$ReleaseTool`" keygen --key-id srelm-ed25519-2026-01 --out-dir `"$(Join-Path $ServiceRepoDir 'keys')`""
}

if (-not (Test-Path $ManifestPath -PathType Leaf)) {
  throw "未找到 manifest.json: $ManifestPath"
}

$Manifest = ([System.IO.File]::ReadAllText($ManifestPath, $Utf8NoBom)) | ConvertFrom-Json
$Version = [string]$Manifest.version
if ([string]::IsNullOrWhiteSpace($Version)) {
  throw "manifest.json 缺少有效的 version 字段"
}

$OutPath = if ([System.IO.Path]::IsPathRooted($OutDir)) { $OutDir } else { Join-Path $RootDir $OutDir }
$ZipName = "$AppId-v$Version.zip"
$ZipPath = Join-Path $OutPath $ZipName

if ([string]::IsNullOrWhiteSpace($FallbackUrl)) {
  $FallbackUrl = "https://github.com/Hello-Moeka/$AppId/releases/download/v$Version/$ZipName"
}

if (-not $SkipPack) {
  Write-Host "1/4 正在打包扩展 ZIP..." -ForegroundColor Cyan
  $packArgs = @(
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $PackScript,
    "-BaseUrl", $PublicUrl,
    "-Changelog", $Changelog,
    "-OutDir", $OutPath
  )
  if (-not [string]::IsNullOrWhiteSpace($FallbackUrl)) {
    $packArgs += @("-FallbackUrl", $FallbackUrl)
  }
  & powershell @packArgs
  if ($LASTEXITCODE -ne 0) {
    throw "打包失败 (退出码: $LASTEXITCODE)"
  }
}

if (-not (Test-Path $ZipPath -PathType Leaf)) {
  throw "未找到扩展 ZIP 包: $ZipPath"
}

Write-Host "2/4 正在调用 srelm-release publish-extension 生成签名清单与兼容 latest.json..." -ForegroundColor Cyan
$pubArgs = @(
  "publish-extension",
  "--data-dir", $DataDir,
  "--key", $KeyPath,
  "--public-url", $PublicUrl,
  "--compat-url", $CompatUrl,
  "--app-id", $AppId,
  "--zip", $ZipPath,
  "--changelog", $Changelog
)
if (-not [string]::IsNullOrWhiteSpace($FallbackUrl)) {
  $pubArgs += @("--fallback-url", $FallbackUrl)
}
& $ReleaseTool @pubArgs
if ($LASTEXITCODE -ne 0) {
  throw "srelm-release publish-extension 失败 (退出码: $LASTEXITCODE)"
}

Write-Host "3/4 正在调用 srelm-release verify 校验签名与资产 SHA-256..." -ForegroundColor Cyan
$verifyArgs = @(
  "verify",
  "--data-dir", $DataDir,
  "--app-id", $AppId
)
if (-not [string]::IsNullOrWhiteSpace($PubKeyPath)) {
  $verifyArgs += @("--pubkey", $PubKeyPath)
}
& $ReleaseTool @verifyArgs
if ($LASTEXITCODE -ne 0) {
  throw "srelm-release verify 失败 (退出码: $LASTEXITCODE)"
}

if (-not $SkipDeploy) {
  Write-Host "4/4 正在调用 srelm-release deploy 原子部署到远端服务器..." -ForegroundColor Cyan
  $deployArgs = @(
    "deploy",
    "--data-dir", $DataDir,
    "--server", $Server,
    "--remote-data-dir", $RemoteDataDir,
    "--owner", $Owner
  )
  if (-not [string]::IsNullOrWhiteSpace($ReloadUrl)) {
    $deployArgs += @("--reload-url", $ReloadUrl)
  }
  if (-not [string]::IsNullOrWhiteSpace($MetricsToken)) {
    $deployArgs += @("--metrics-token", $MetricsToken)
  }
  & $ReleaseTool @deployArgs
  if ($LASTEXITCODE -ne 0) {
    throw "srelm-release deploy 失败 (退出码: $LASTEXITCODE)"
  }
} else {
  Write-Host "4/4 已跳过远端部署 (-SkipDeploy)。" -ForegroundColor Yellow
}

$NormalizedBase = $PublicUrl.Trim().TrimEnd("/")
Write-Host ""
Write-Host "发布流程完成：" -ForegroundColor Green
Write-Host "  版本:     v$Version" -ForegroundColor White
Write-Host "  扩展包:   $ZipPath" -ForegroundColor White
Write-Host "  数据目录: $DataDir" -ForegroundColor White
Write-Host "  兼容清单: $NormalizedBase/v1/apps/$AppId/latest.json" -ForegroundColor White
Write-Host "  签名清单: $NormalizedBase/v1/apps/$AppId/manifest.json" -ForegroundColor White
Write-Host "  门户页面: $NormalizedBase/apps/$AppId" -ForegroundColor White
