param(
  [string]$ManifestUrl = "",
  [switch]$Force
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
try {
  $secProto = [Net.SecurityProtocolType]::Tls12
  if ([Enum]::GetNames([Net.SecurityProtocolType]) -contains "Tls13") {
    $secProto = $secProto -bor [Net.SecurityProtocolType]::Tls13
  }
  [Net.ServicePointManager]::SecurityProtocol = $secProto
} catch {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
}

$DefaultManifestUrl = "https://update.srelm.cn/v1/apps/bili-guild-helper/latest.json"
$RootDir = Split-Path -Parent $PSScriptRoot
$ManifestPath = Join-Path $RootDir "manifest.json"
$SourceFile = Join-Path $PSScriptRoot "update-source.txt"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Compare-SemVer {
  param([string]$A, [string]$B)
  $cleanA = ($A -replace '^[vV]', '').Split('-')[0].Split('.')
  $cleanB = ($B -replace '^[vV]', '').Split('-')[0].Split('.')
  $maxLen = [Math]::Max($cleanA.Length, $cleanB.Length)
  for ($i = 0; $i -lt $maxLen; $i++) {
    $va = if ($i -lt $cleanA.Length -and $cleanA[$i] -match '^\d+$') { [int]$cleanA[$i] } else { 0 }
    $vb = if ($i -lt $cleanB.Length -and $cleanB[$i] -match '^\d+$') { [int]$cleanB[$i] } else { 0 }
    if ($va -gt $vb) { return 1 }
    if ($va -lt $vb) { return -1 }
  }
  return 0
}

function Get-HttpErrorInfo {
  param([System.Exception]$Exception)

  $statusCode = 0
  $isTimeout = $false
  $fallbackAllowed = $false
  $retryAfter = ""
  $message = if ($Exception) { [string]$Exception.Message } else { "未知错误" }

  $cur = $Exception
  while ($cur) {
    if ($cur -is [System.Net.WebException]) {
      if ($cur.Status -eq [System.Net.WebExceptionStatus]::Timeout) {
        $isTimeout = $true
      }
      if ($cur.Response) {
        try {
          if ($cur.Response -is [System.Net.HttpWebResponse]) {
            $statusCode = [int]$cur.Response.StatusCode
          } elseif ($cur.Response.StatusCode) {
            $statusCode = [int]$cur.Response.StatusCode
          }
          if ($cur.Response.Headers) {
            foreach ($k in $cur.Response.Headers.AllKeys) {
              if ($k -ieq "X-Fallback-Allowed" -and [string]$cur.Response.Headers[$k] -eq "1") {
                $fallbackAllowed = $true
              } elseif ($k -ieq "Retry-After") {
                $retryAfter = [string]$cur.Response.Headers[$k]
              }
            }
          }
        } catch {}
      }
    } elseif ($cur.GetType().FullName -eq "Microsoft.PowerShell.Commands.HttpResponseException" -or $cur.PSObject.Properties["Response"]) {
      $resp = $cur.Response
      if ($resp) {
        try {
          if ($resp.StatusCode) {
            $statusCode = [int]$resp.StatusCode
          }
          if ($resp.Headers) {
            foreach ($h in $resp.Headers) {
              if ($h.Key -ieq "X-Fallback-Allowed") {
                $vals = @($h.Value)
                if ($vals -contains "1") { $fallbackAllowed = $true }
              } elseif ($h.Key -ieq "Retry-After") {
                $retryAfter = (@($h.Value) -join ",")
              }
            }
          }
        } catch {}
      }
    } elseif ($cur -is [System.Threading.Tasks.TaskCanceledException] -or $cur -is [System.TimeoutException]) {
      $isTimeout = $true
    }
    $cur = $cur.InnerException
  }

  if (-not $isTimeout -and ($message -match '超时|timed?\s*out')) {
    $isTimeout = $true
  }

  return [PSCustomObject]@{
    StatusCode      = $statusCode
    IsTimeout       = $isTimeout
    FallbackAllowed = $fallbackAllowed
    RetryAfter      = $retryAfter
    Message         = $message
  }
}

$script:PowSolverReady = $false
function Ensure-PowSolver {
  if ($script:PowSolverReady) { return $true }
  if ("SrelmGuildHelper.PowSolver" -as [type]) {
    $script:PowSolverReady = $true
    return $true
  }
  $code = @"
using System;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;

namespace SrelmGuildHelper {
  public static class PowSolver {
    public static string Solve(string nonce, string asset, int difficulty, int timeoutMs) {
      if (difficulty <= 0 || difficulty > 32) {
        throw new ArgumentOutOfRangeException("difficulty");
      }
      byte[] prefix = Encoding.UTF8.GetBytes(nonce + ":" + asset + ":");
      byte[] buf = new byte[prefix.Length + 32];
      Buffer.BlockCopy(prefix, 0, buf, 0, prefix.Length);

      Stopwatch sw = Stopwatch.StartNew();
      using (SHA256 sha = SHA256.Create()) {
        for (ulong counter = 0; ; counter++) {
          if ((counter & 0xfffUL) == 0 && sw.ElapsedMilliseconds > timeoutMs) {
            throw new TimeoutException("PoW 求解超时");
          }
          string numStr = counter.ToString();
          int numLen = Encoding.ASCII.GetBytes(numStr, 0, numStr.Length, buf, prefix.Length);
          byte[] hash = sha.ComputeHash(buf, 0, prefix.Length + numLen);
          uint top32 = ((uint)hash[0] << 24) | ((uint)hash[1] << 16) | ((uint)hash[2] << 8) | (uint)hash[3];
          bool ok = (difficulty == 32) ? (top32 == 0U) : ((top32 >> (32 - difficulty)) == 0U);
          if (ok) {
            return numStr;
          }
        }
      }
    }
  }
}
"@
  try {
    Add-Type -TypeDefinition $code -Language CSharp -ErrorAction Stop | Out-Null
    $script:PowSolverReady = $true
    return $true
  } catch {
    return $false
  }
}

function Test-HashLeadingZeroBits {
  param(
    [byte[]]$HashBytes,
    [int]$Difficulty
  )
  $remaining = $Difficulty
  for ($i = 0; $i -lt $HashBytes.Length -and $remaining -gt 0; $i++) {
    $b = [int]$HashBytes[$i]
    if ($remaining -ge 8) {
      if ($b -ne 0) { return $false }
      $remaining -= 8
    } else {
      $shift = 8 - $remaining
      if (($b -shr $shift) -ne 0) { return $false }
      $remaining = 0
    }
  }
  return ($remaining -eq 0)
}

function Solve-UpdatePoW {
  param(
    [string]$Nonce,
    [string]$Asset,
    [int]$Difficulty,
    [int]$TimeoutSec = 25
  )
  if ($Difficulty -le 0 -or $Difficulty -gt 32) {
    throw "无效的 PoW 难度值: $Difficulty"
  }
  if ([string]::IsNullOrWhiteSpace($Nonce) -or [string]::IsNullOrWhiteSpace($Asset)) {
    throw "PoW 挑战参数缺失 (nonce/asset)"
  }

  $timeoutMs = [Math]::Max(5, $TimeoutSec) * 1000
  if (Ensure-PowSolver) {
    return [SrelmGuildHelper.PowSolver]::Solve($Nonce, $Asset, $Difficulty, $timeoutMs)
  }

  $sha = [System.Security.Cryptography.SHA256]::Create()
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  try {
    for ([uint64]$counter = 0; ; $counter++) {
      if ((($counter -band 0x3ff) -eq 0) -and $sw.ElapsedMilliseconds -gt $timeoutMs) {
        throw "PoW 求解超时"
      }
      $sol = $counter.ToString()
      $bytes = [System.Text.Encoding]::UTF8.GetBytes("${Nonce}:${Asset}:${sol}")
      $hash = $sha.ComputeHash($bytes)
      if (Test-HashLeadingZeroBits -HashBytes $hash -Difficulty $Difficulty) {
        return $sol
      }
    }
  } finally {
    $sha.Dispose()
  }
}

function Assert-PackageIntegrity {
  param(
    [string]$FilePath,
    [int64]$ExpectedSize,
    [string]$ExpectedSha256
  )
  if (-not (Test-Path $FilePath -PathType Leaf)) {
    throw "下载文件不存在: $FilePath"
  }
  $actualSize = (Get-Item $FilePath).Length
  if ($ExpectedSize -gt 0 -and $actualSize -ne $ExpectedSize) {
    throw "文件大小校验失败: 期望 $ExpectedSize 字节，实际 $actualSize 字节"
  }
  if (-not [string]::IsNullOrWhiteSpace($ExpectedSha256)) {
    $wantSha = $ExpectedSha256.Trim().ToLowerInvariant()
    $actualSha = (Get-FileHash -Path $FilePath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualSha -ne $wantSha) {
      throw "SHA-256 校验失败: 期望 $wantSha，实际 $actualSha"
    }
  }
}

function Invoke-TicketDownload {
  param(
    [string]$TicketApi,
    [string]$AppId,
    [string]$Channel,
    [string]$AssetId,
    [string]$ClientVersion,
    [int64]$ExpectedSize,
    [string]$ExpectedSha256,
    [string]$OutFile,
    [hashtable]$Headers
  )

  $apiBase = $TicketApi.Trim().TrimEnd("/")
  $maxAttempts = 2
  for ($attempt = 1; $attempt -le $maxAttempts; $attempt++) {
    $challengeUrl = "{0}/v1/challenge?app={1}&asset={2}&channel={3}" -f `
      $apiBase, `
      [Uri]::EscapeDataString($AppId), `
      [Uri]::EscapeDataString($AssetId), `
      [Uri]::EscapeDataString($Channel)

    Write-Host "正在申请 PoW 下载挑战..." -ForegroundColor Cyan
    $challenge = Invoke-RestMethod -Uri $challengeUrl -Headers $Headers -TimeoutSec 15
    if (-not $challenge.challengeId -or -not $challenge.nonce -or -not $challenge.difficulty) {
      throw "服务端挑战响应缺少必要字段"
    }

    $diff = [int]$challenge.difficulty
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $solution = Solve-UpdatePoW -Nonce ([string]$challenge.nonce) -Asset $AssetId -Difficulty $diff -TimeoutSec 25
    $sw.Stop()
    Write-Host ("PoW 求解完成 (difficulty={0}, 耗时 {1} ms)" -f $diff, [int]$sw.ElapsedMilliseconds) -ForegroundColor Gray

    $ticketBodyObj = [ordered]@{
      app           = $AppId
      channel       = $Channel
      challengeId   = [string]$challenge.challengeId
      solution      = $solution
      asset         = $AssetId
      clientVersion = $ClientVersion
    }
    $ticketJson = $ticketBodyObj | ConvertTo-Json -Compress
    $ticketBytes = [System.Text.Encoding]::UTF8.GetBytes($ticketJson)
    $ticketUrl = "$apiBase/v1/ticket"

    try {
      $ticketResp = Invoke-RestMethod -Uri $ticketUrl -Method Post -ContentType "application/json; charset=utf-8" -Body $ticketBytes -Headers $Headers -TimeoutSec 15
    } catch {
      $errInfo = Get-HttpErrorInfo -Exception $_.Exception
      if ($errInfo.StatusCode -eq 403 -and $attempt -lt $maxAttempts) {
        Write-Host "PoW 挑战已失效或被拒绝 (HTTP 403)，正在重新获取挑战..." -ForegroundColor Yellow
        continue
      }
      throw
    }

    $relDl = [string]$ticketResp.downloadUrl
    if ([string]::IsNullOrWhiteSpace($relDl)) {
      throw "票据响应缺少 downloadUrl"
    }
    $fullDlUrl = if ($relDl -match '^https?://') {
      $relDl
    } elseif ($relDl.StartsWith("/")) {
      $apiBase + $relDl
    } else {
      $apiBase + "/" + $relDl
    }

    Write-Host "正在通过安全票据通道下载更新包..." -ForegroundColor Cyan
    if (Test-Path $OutFile) {
      Remove-Item -Path $OutFile -Force -ErrorAction SilentlyContinue
    }
    Invoke-WebRequest -UseBasicParsing -Uri $fullDlUrl -OutFile $OutFile -Headers $Headers -TimeoutSec 60

    Assert-PackageIntegrity -FilePath $OutFile -ExpectedSize $ExpectedSize -ExpectedSha256 $ExpectedSha256
    Write-Host "主源下载与 SHA-256 强校验通过。" -ForegroundColor Green
    return
  }
}

function Invoke-FallbackDownloads {
  param(
    [string[]]$FallbackUrls,
    [int64]$ExpectedSize,
    [string]$ExpectedSha256,
    [string]$OutFile,
    [hashtable]$Headers
  )
  if (-not $FallbackUrls -or $FallbackUrls.Count -eq 0) {
    return $false
  }

  for ($idx = 0; $idx -lt $FallbackUrls.Count; $idx++) {
    $fbUrl = $FallbackUrls[$idx]
    Write-Host ("正在尝试备用源 ({0}/{1}): {2}" -f ($idx + 1), $FallbackUrls.Count, $fbUrl) -ForegroundColor Yellow
    try {
      if (Test-Path $OutFile) {
        Remove-Item -Path $OutFile -Force -ErrorAction SilentlyContinue
      }
      Invoke-WebRequest -UseBasicParsing -Uri $fbUrl -OutFile $OutFile -Headers $Headers -TimeoutSec 90
      Assert-PackageIntegrity -FilePath $OutFile -ExpectedSize $ExpectedSize -ExpectedSha256 $ExpectedSha256
      Write-Host "备用源下载与 SHA-256 强校验通过。" -ForegroundColor Green
      return $true
    } catch {
      $fbErr = Get-HttpErrorInfo -Exception $_.Exception
      Write-Host ("备用源失败: {0}" -f $fbErr.Message) -ForegroundColor Red
    }
  }
  return $false
}

function Copy-ItemRecursiveExact {
  param([string]$Src, [string]$Dst, [switch]$IsDir)
  if ($IsDir) {
    if (Test-Path $Dst) {
      Remove-Item -Path $Dst -Recurse -Force
    }
    Copy-Item -Path $Src -Destination $Dst -Recurse -Force
  } else {
    if (Test-Path $Dst -PathType Container) {
      Remove-Item -Path $Dst -Recurse -Force
    }
    $parent = Split-Path -Parent $Dst
    if (-not (Test-Path $parent)) {
      New-Item -ItemType Directory -Force -Path $parent | Out-Null
    }
    Copy-Item -Path $Src -Destination $Dst -Force
  }
}

if ([string]::IsNullOrWhiteSpace($ManifestUrl) -and (Test-Path $SourceFile)) {
  $ManifestUrl = ([System.IO.File]::ReadAllText($SourceFile, $Utf8NoBom)).Trim()
  if ($ManifestUrl -match '^https?://biliext\.srelm\.cn/latest\.json/?(\?.*)?$') {
    $ManifestUrl = $DefaultManifestUrl
    Write-Host "检测到旧版更新源 biliext.srelm.cn，已自动切换至 $DefaultManifestUrl" -ForegroundColor Yellow
    try {
      [System.IO.File]::WriteAllText($SourceFile, $DefaultManifestUrl, $Utf8NoBom)
    } catch {}
  }
}

if ([string]::IsNullOrWhiteSpace($ManifestUrl)) {
  $inputUrl = Read-Host "请输入更新清单地址 (回车默认 $DefaultManifestUrl)"
  if ([string]::IsNullOrWhiteSpace($inputUrl)) {
    $ManifestUrl = $DefaultManifestUrl
  } else {
    $ManifestUrl = $inputUrl.Trim()
  }
}

if ([string]::IsNullOrWhiteSpace($ManifestUrl)) {
  throw "未提供更新清单地址，已取消。"
}

$CurrentVersion = "0.0.0"
if (Test-Path $ManifestPath) {
  $curManifest = ([System.IO.File]::ReadAllText($ManifestPath, $Utf8NoBom)) | ConvertFrom-Json
  if ($curManifest.version) {
    $CurrentVersion = [string]$curManifest.version
  }
}

Write-Host "当前本地版本: v$CurrentVersion" -ForegroundColor Cyan
Write-Host "正在检查更新: $ManifestUrl" -ForegroundColor Gray

$headers = @{ "User-Agent" = "BiliGuildHelper-Updater/2.0"; "Cache-Control" = "no-cache" }
$Remote = Invoke-RestMethod -Uri $ManifestUrl -Headers $headers -TimeoutSec 15

$AppId = "bili-guild-helper"
$Channel = "stable"
$LatestVersion = ""
$DownloadUrl = ""
$Changelog = ""
$TicketApi = ""
$AssetId = ""
[int64]$ExpectedSize = 0
$ExpectedSha256 = ""
[string[]]$FallbackUrls = @()

if ($Remote.tag_name -and -not $Remote.version) {
  $LatestVersion = ([string]$Remote.tag_name -replace '^[vV]', '').Trim()
  $Changelog = [string]$Remote.body
  $zipAsset = @($Remote.assets) | Where-Object { $_.name -like "*.zip" } | Select-Object -First 1
  if ($zipAsset) {
    $DownloadUrl = [string]$zipAsset.browser_download_url
    if ($zipAsset.size) {
      $ExpectedSize = [int64]$zipAsset.size
    }
    if ($zipAsset.digest -and ([string]$zipAsset.digest -match '^sha256:([a-fA-F0-9]{64})$')) {
      $ExpectedSha256 = $Matches[1].ToLowerInvariant()
    }
  }
} else {
  if ($Remote.appId) { $AppId = [string]$Remote.appId }
  if ($Remote.channel) { $Channel = [string]$Remote.channel }
  $LatestVersion = ([string]$Remote.version -replace '^[vV]', '').Trim()
  $Changelog = [string]$Remote.changelog
  $DownloadUrl = [string]$Remote.downloadUrl
  if ([string]::IsNullOrWhiteSpace($DownloadUrl) -and $Remote.zipUrl) {
    $DownloadUrl = [string]$Remote.zipUrl
  }
  if ($Remote.ticketApi) { $TicketApi = ([string]$Remote.ticketApi).Trim() }
  if ($Remote.assetId) { $AssetId = ([string]$Remote.assetId).Trim() }
  if ($Remote.size) { $ExpectedSize = [int64]$Remote.size }
  if ($Remote.sha256) { $ExpectedSha256 = ([string]$Remote.sha256).Trim().ToLowerInvariant() }
  if ($Remote.fallbackUrls) {
    $FallbackUrls = @(
      @($Remote.fallbackUrls) |
        ForEach-Object { ([string]$_).Trim() } |
        Where-Object { $_ -match '^https?://' }
    )
  }
}

if ([string]::IsNullOrWhiteSpace($LatestVersion)) {
  throw "远端清单缺少版本号"
}

if (-not $Force -and ((Compare-SemVer $LatestVersion $CurrentVersion) -le 0)) {
  Write-Host "当前已是最新版本 (v$CurrentVersion)，无需更新。" -ForegroundColor Green
  exit 0
}

$UseTicketMode = (-not [string]::IsNullOrWhiteSpace($TicketApi)) -and (-not [string]::IsNullOrWhiteSpace($AssetId))
if ($UseTicketMode) {
  if ($TicketApi -notmatch '^https?://') {
    throw "远端清单 ticketApi 无效: $TicketApi"
  }
  if ($ExpectedSize -le 0) {
    throw "远端清单缺少有效的 size 字段，已拒绝下载"
  }
  if ($ExpectedSha256 -notmatch '^[a-f0-9]{64}$') {
    throw "远端清单缺少有效的 64 位 SHA-256 校验值，已拒绝下载"
  }
} else {
  if (([string]::IsNullOrWhiteSpace($DownloadUrl) -or ($DownloadUrl -notmatch '^https?://')) -and $FallbackUrls.Count -eq 0) {
    throw "远端清单缺少有效的下载链接 (downloadUrl): $DownloadUrl"
  }
}

Write-Host "发现新版本: v$LatestVersion" -ForegroundColor Yellow
if ($Changelog) {
  Write-Host "更新内容:`n$Changelog" -ForegroundColor White
}

$TempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("gah_update_" + [guid]::NewGuid().ToString("N"))
$ZipFile = Join-Path $TempDir "update.zip"
$ExtractDir = Join-Path $TempDir "extracted"
$BackupDir = Join-Path $TempDir "backup"
New-Item -ItemType Directory -Force -Path $TempDir, $ExtractDir, $BackupDir | Out-Null

$PreserveBackup = $false

try {
  if ($UseTicketMode) {
    $primaryOk = $false
    $primaryErrMsg = ""
    try {
      Invoke-TicketDownload `
        -TicketApi $TicketApi `
        -AppId $AppId `
        -Channel $Channel `
        -AssetId $AssetId `
        -ClientVersion $CurrentVersion `
        -ExpectedSize $ExpectedSize `
        -ExpectedSha256 $ExpectedSha256 `
        -OutFile $ZipFile `
        -Headers $headers
      $primaryOk = $true
    } catch {
      $errInfo = Get-HttpErrorInfo -Exception $_.Exception
      $primaryErrMsg = $errInfo.Message
      if ($errInfo.StatusCode -eq 429) {
        $fbTag = if ($errInfo.FallbackAllowed) { "X-Fallback-Allowed: 1" } else { "HTTP 429" }
        $raTag = if ($errInfo.RetryAfter) { ", Retry-After: $($errInfo.RetryAfter)s" } else { "" }
        Write-Host "主源触发限流/熔断 ($fbTag$raTag)，准备切换备用源..." -ForegroundColor Yellow
      } elseif ($errInfo.IsTimeout) {
        Write-Host "主源请求超时，准备切换备用源..." -ForegroundColor Yellow
      } else {
        Write-Host "主源下载或校验失败: $primaryErrMsg" -ForegroundColor Yellow
      }
    }

    if (-not $primaryOk) {
      if ($FallbackUrls.Count -eq 0) {
        throw "主源下载失败且清单未提供 fallbackUrls 备用源: $primaryErrMsg"
      }
      $fbOk = Invoke-FallbackDownloads `
        -FallbackUrls $FallbackUrls `
        -ExpectedSize $ExpectedSize `
        -ExpectedSha256 $ExpectedSha256 `
        -OutFile $ZipFile `
        -Headers $headers
      if (-not $fbOk) {
        throw "主源及全部 $($FallbackUrls.Count) 个备用源均下载或校验失败。"
      }
    }
  } else {
    $directOk = $false
    $directErrMsg = ""
    if ($DownloadUrl -match '^https?://') {
      try {
        Write-Host "正在下载更新包..." -ForegroundColor Cyan
        Invoke-WebRequest -UseBasicParsing -Uri $DownloadUrl -OutFile $ZipFile -Headers $headers -TimeoutSec 60
        Assert-PackageIntegrity -FilePath $ZipFile -ExpectedSize $ExpectedSize -ExpectedSha256 $ExpectedSha256
        $directOk = $true
      } catch {
        $directErrMsg = (Get-HttpErrorInfo -Exception $_.Exception).Message
        Write-Host "主下载失败: $directErrMsg" -ForegroundColor Yellow
      }
    }
    if (-not $directOk) {
      if ($FallbackUrls.Count -gt 0) {
        $fbOk = Invoke-FallbackDownloads `
          -FallbackUrls $FallbackUrls `
          -ExpectedSize $ExpectedSize `
          -ExpectedSha256 $ExpectedSha256 `
          -OutFile $ZipFile `
          -Headers $headers
        if (-not $fbOk) {
          throw "主源及备用源均下载或校验失败: $directErrMsg"
        }
      } else {
        throw "更新包下载或校验失败: $directErrMsg"
      }
    }
  }

  Write-Host "正在解压并预检更新包..." -ForegroundColor Cyan
  Expand-Archive -Path $ZipFile -DestinationPath $ExtractDir -Force

  $PayloadRoot = $ExtractDir
  if (-not (Test-Path (Join-Path $PayloadRoot "manifest.json") -PathType Leaf)) {
    $subDirs = @(Get-ChildItem -Path $ExtractDir -Directory)
    if ($subDirs.Count -eq 1 -and (Test-Path (Join-Path $subDirs[0].FullName "manifest.json") -PathType Leaf)) {
      $PayloadRoot = $subDirs[0].FullName
    } else {
      throw "更新包内未找到有效的 manifest.json，已中止覆盖。"
    }
  }

  $newManifestPath = Join-Path $PayloadRoot "manifest.json"
  try {
    $newManifestObj = ([System.IO.File]::ReadAllText($newManifestPath, $Utf8NoBom)) | ConvertFrom-Json
  } catch {
    throw "更新包内的 manifest.json 不是有效的 JSON: $($_.Exception.Message)"
  }
  if (-not $newManifestObj.manifest_version -or [string]::IsNullOrWhiteSpace([string]$newManifestObj.version)) {
    throw "更新包内的 manifest.json 缺少 manifest_version 或 version 字段"
  }
  if (-not (Test-Path (Join-Path $PayloadRoot "src") -PathType Container)) {
    throw "更新包内缺少 src 目录，已中止覆盖。"
  }

  Write-Host "正在备份当前关键文件与目录..." -ForegroundColor Cyan
  $PayloadEntries = @(Get-ChildItem -Path $PayloadRoot -Force)
  $CriticalSet = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
  foreach ($baseName in @("manifest.json", "popup.html", "popup.css", "popup.js", "README.md", "src", "scripts")) {
    [void]$CriticalSet.Add($baseName)
  }
  foreach ($entry in $PayloadEntries) {
    [void]$CriticalSet.Add($entry.Name)
  }

  $BackedUpItems = @()
  $CreatedItems = @()

  foreach ($name in $CriticalSet) {
    $srcItem = Join-Path $RootDir $name
    $bakItem = Join-Path $BackupDir $name
    if (Test-Path $srcItem) {
      $isDir = Test-Path $srcItem -PathType Container
      Copy-ItemRecursiveExact -Src $srcItem -Dst $bakItem -IsDir:$isDir
      $BackedUpItems += [PSCustomObject]@{ Name = $name; IsDir = $isDir }
    } elseif ($PayloadEntries | Where-Object { $_.Name -ieq $name }) {
      $CreatedItems += $name
    }
  }

  Write-Host "正在覆盖本地扩展文件..." -ForegroundColor Cyan
  try {
    # 优先覆盖 manifest.json，其余条目按名序覆盖
    $OrderedEntries = @(
      @($PayloadEntries | Where-Object { $_.Name -ieq "manifest.json" }) +
      @($PayloadEntries | Where-Object { $_.Name -ine "manifest.json" } | Sort-Object Name)
    )

    foreach ($entry in $OrderedEntries) {
      $destPath = Join-Path $RootDir $entry.Name
      if ($entry.PSIsContainer) {
        if ($entry.Name -ieq "src") {
          if (Test-Path $destPath) {
            Remove-Item -Path $destPath -Recurse -Force
          }
          Copy-Item -Path $entry.FullName -Destination $destPath -Recurse -Force
        } else {
          if (Test-Path $destPath -PathType Leaf) {
            throw "目标路径是文件而非目录，无法覆盖目录: $destPath"
          }
          if (-not (Test-Path $destPath)) {
            New-Item -ItemType Directory -Force -Path $destPath | Out-Null
          }
          $subChildren = @(Get-ChildItem -Path $entry.FullName -Force)
          foreach ($sub in $subChildren) {
            Copy-Item -Path $sub.FullName -Destination $destPath -Recurse -Force
          }
        }
      } else {
        if (Test-Path $destPath -PathType Container) {
          throw "目标路径是目录而非文件，无法覆盖文件: $destPath"
        }
        Copy-Item -Path $entry.FullName -Destination $destPath -Force
      }
    }

    # 覆盖后完整性校验
    if (-not (Test-Path $ManifestPath -PathType Leaf)) {
      throw "覆盖后缺少 manifest.json"
    }
    $appliedManifest = ([System.IO.File]::ReadAllText($ManifestPath, $Utf8NoBom)) | ConvertFrom-Json
    if (([string]$appliedManifest.version).Trim() -ne ([string]$newManifestObj.version).Trim()) {
      throw "覆盖后 manifest.json 版本号不一致"
    }
    $payloadFiles = @(Get-ChildItem -Path $PayloadRoot -Recurse -File -Force)
    foreach ($pf in $payloadFiles) {
      $rel = $pf.FullName.Substring($PayloadRoot.Length).TrimStart('\', '/')
      $targetFile = Join-Path $RootDir $rel
      if (-not (Test-Path $targetFile -PathType Leaf)) {
        throw "覆盖后缺少文件: $rel"
      }
      if ((Get-Item $targetFile).Length -ne $pf.Length) {
        throw "覆盖后文件大小不一致: $rel"
      }
    }
  } catch {
    $applyErr = $_
    Write-Host ("覆盖更新失败，正在自动回滚: {0}" -f $applyErr.Exception.Message) -ForegroundColor Red
    try {
      foreach ($created in $CreatedItems) {
        $p = Join-Path $RootDir $created
        if (Test-Path $p) {
          Remove-Item -Path $p -Recurse -Force
        }
      }
      foreach ($bak in $BackedUpItems) {
        $srcBak = Join-Path $BackupDir $bak.Name
        $dstOrig = Join-Path $RootDir $bak.Name
        Copy-ItemRecursiveExact -Src $srcBak -Dst $dstOrig -IsDir:$bak.IsDir
      }
      Write-Host "已成功回滚至更新前版本 (v$CurrentVersion)。" -ForegroundColor Yellow
    } catch {
      $PreserveBackup = $true
      Write-Host ("自动回滚失败！备份目录已保留在: {0}，错误: {1}" -f $BackupDir, $_.Exception.Message) -ForegroundColor Red
    }
    throw $applyErr
  }

  Write-Host "更新成功！已升级至 v$LatestVersion。" -ForegroundColor Green
  Write-Host "请前往 Chrome 的 chrome://extensions/ 页面点击本扩展的「重新加载」图标。" -ForegroundColor Yellow
} finally {
  if (-not $PreserveBackup -and (Test-Path $TempDir)) {
    Remove-Item -Path $TempDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
