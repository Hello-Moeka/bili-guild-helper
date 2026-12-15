param(
  [string]$BaseUrl = "https://update.srelm.cn",
  [string]$Changelog = "常规功能优化与问题修复",
  [string]$OutDir = "release",
  [string]$FallbackUrl = "",
  [switch]$SkipLatestJson
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$AppId = "bili-guild-helper"
$RootDir = Split-Path -Parent $PSScriptRoot
$ManifestPath = Join-Path $RootDir "manifest.json"
if (-not (Test-Path $ManifestPath)) {
  throw "未找到 manifest.json: $ManifestPath"
}

$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$ManifestRaw = [System.IO.File]::ReadAllText($ManifestPath, $Utf8NoBom)
$Manifest = $ManifestRaw | ConvertFrom-Json
$Version = [string]$Manifest.version
if ([string]::IsNullOrWhiteSpace($Version)) {
  throw "manifest.json 缺少有效的 version 字段"
}

if ([System.IO.Path]::IsPathRooted($OutDir)) {
  $OutPath = $OutDir
} else {
  $OutPath = Join-Path $RootDir $OutDir
}
New-Item -ItemType Directory -Force -Path $OutPath | Out-Null

$ZipName = "$AppId-v$Version.zip"
$ZipPath = Join-Path $OutPath $ZipName
$LatestJsonPath = Join-Path $OutPath "latest.json"

$TempStage = Join-Path ([System.IO.Path]::GetTempPath()) ("gah_release_" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $TempStage | Out-Null

try {
  $RootFiles = @("manifest.json", "popup.html", "popup.css", "popup.js", "README.md")
  foreach ($rf in $RootFiles) {
    $srcFile = Join-Path $RootDir $rf
    if (Test-Path $srcFile) {
      Copy-Item -Path $srcFile -Destination (Join-Path $TempStage $rf) -Force
    }
  }

  $SrcDir = Join-Path $RootDir "src"
  if (Test-Path $SrcDir) {
    Copy-Item -Path $SrcDir -Destination (Join-Path $TempStage "src") -Recurse -Force
  }

  $ScriptsStage = Join-Path $TempStage "scripts"
  New-Item -ItemType Directory -Force -Path $ScriptsStage | Out-Null
  foreach ($sf in @("update-local.ps1", "一键更新.bat", "update-source.txt")) {
    $srcScript = Join-Path $PSScriptRoot $sf
    if (Test-Path $srcScript) {
      Copy-Item -Path $srcScript -Destination (Join-Path $ScriptsStage $sf) -Force
    }
  }

  if (Test-Path $ZipPath) {
    Remove-Item -Path $ZipPath -Force
  }
  Compress-Archive -Path (Join-Path $TempStage "*") -DestinationPath $ZipPath -Force

  $ZipSize = (Get-Item $ZipPath).Length
  $ZipSha256 = (Get-FileHash -Path $ZipPath -Algorithm SHA256).Hash.ToLowerInvariant()

  if (-not $SkipLatestJson) {
    $NormalizedBase = $BaseUrl.Trim().TrimEnd("/")
    if (-not $NormalizedBase) {
      $NormalizedBase = "https://update.srelm.cn"
    }
    $PageUrl = "$NormalizedBase/apps/$AppId"
    $LatestObj = [ordered]@{
      appId       = $AppId
      version     = $Version
      publishedAt = (Get-Date).ToString("yyyy-MM-ddTHH:mm:sszzz")
      changelog   = $Changelog
      downloadUrl = $PageUrl
      pageUrl     = $PageUrl
      assetId     = "ext:$Version"
      filename    = $ZipName
      size        = [int64]$ZipSize
      sha256      = $ZipSha256
      ticketApi   = $NormalizedBase
    }
    if (-not [string]::IsNullOrWhiteSpace($FallbackUrl)) {
      $LatestObj["fallbackUrls"] = @($FallbackUrl.Trim())
    }
    $LatestJsonText = $LatestObj | ConvertTo-Json -Depth 4
    [System.IO.File]::WriteAllText($LatestJsonPath, $LatestJsonText + "`n", $Utf8NoBom)
  }

  Write-Output "PACK_OK"
  Write-Output "Version: v$Version"
  Write-Output "ZipPath: $ZipPath"
  Write-Output "Size: $ZipSize"
  Write-Output "Sha256: $ZipSha256"
  if (-not $SkipLatestJson) {
    Write-Output "LatestJson: $LatestJsonPath"
  }
} finally {
  if (Test-Path $TempStage) {
    Remove-Item -Path $TempStage -Recurse -Force -ErrorAction SilentlyContinue
  }
}
