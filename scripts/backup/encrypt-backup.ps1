[CmdletBinding()]
param([switch]$DryRunRetention)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'BackupCommon.psm1') -Force -DisableNameChecking

$openssl = (Get-Command openssl -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -First 1)
if (-not $openssl) { $openssl = 'C:\Program Files\Git\usr\bin\openssl.exe' }
if (-not (Test-Path $openssl)) {
  throw "OpenSSL binary not found for backup encryption."
}

$paths = Ensure-BackupLayout
$keyDir = Join-Path $env:LOCALAPPDATA 'OmborUz\keys'
$keyFile = Join-Path $keyDir 'backup.key'
Protect-BackupDirectory -Path $keyDir

if (-not (Test-Path $keyFile)) {
  $bytes = New-Object byte[] 32
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  $rng.Dispose()
  $hexKey = ($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
  Set-Content -Path $keyFile -Value $hexKey -NoNewline -Encoding ASCII
  & icacls $keyFile /inheritance:r /grant:r "${env:USERNAME}:F" "SYSTEM:F" | Out-Null
  Write-BackupLog -Message "Generated new external 256-bit backup encryption key at $keyFile (ACL restricted)."
}

$encRoot = Join-Path $paths.BaseDir 'encrypted'
$encPgD = Join-Path $encRoot 'postgres\daily'
$encPgW = Join-Path $encRoot 'postgres\weekly'
$encPgM = Join-Path $encRoot 'postgres\monthly'
$encRdD = Join-Path $encRoot 'redis\daily'
$encRdW = Join-Path $encRoot 'redis\weekly'
$encRdM = Join-Path $encRoot 'redis\monthly'
foreach ($d in @($encRoot, (Join-Path $encRoot 'postgres'), $encPgD, $encPgW, $encPgM, (Join-Path $encRoot 'redis'), $encRdD, $encRdW, $encRdM)) {
  Protect-BackupDirectory -Path $d
}

function Protect-ArtifactEncrypted {
  param(
    [string]$SourcePath,
    [string]$DestDailyDir,
    [string]$WeeklyDir,
    [string]$MonthlyDir,
    [string]$Filter
  )
  $leaf = Split-Path -Leaf $SourcePath
  $encPath = Join-Path $DestDailyDir "${leaf}.enc"
  if (-not (Test-Path $encPath)) {
    & $openssl enc -aes-256-cbc -pbkdf2 -iter 100000 -salt -in $SourcePath -out $encPath -pass "file:$keyFile"
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $encPath)) {
      throw "OpenSSL encryption failed for $SourcePath"
    }
    Write-Sha256File -FilePath $encPath | Out-Null
  }
  return Invoke-GfsRetention `
    -DailyDir $DestDailyDir -WeeklyDir $WeeklyDir -MonthlyDir $MonthlyDir `
    -LatestArtifactPath $encPath -ArtifactFilter $Filter `
    -KeepDaily 7 -KeepWeekly 4 -KeepMonthly 12 -DryRun:$DryRunRetention
}

$latestPg = Get-ChildItem -Path $paths.PgDaily -Filter 'ombor_erp_*.dump' -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$latestRdb = Get-ChildItem -Path $paths.RedisDaily -Filter 'ombor_redis_*.rdb' -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$latestAof = Get-ChildItem -Path $paths.RedisDaily -Filter 'ombor_redis_aof_*.tar.gz' -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1

if (-not $latestPg -or -not $latestRdb -or -not $latestAof) {
  throw "Missing source backup artifacts to encrypt."
}

$pgRet = Protect-ArtifactEncrypted -SourcePath $latestPg.FullName -DestDailyDir $encPgD -WeeklyDir $encPgW -MonthlyDir $encPgM -Filter 'ombor_erp_*.dump.enc'
$rdbRet = Protect-ArtifactEncrypted -SourcePath $latestRdb.FullName -DestDailyDir $encRdD -WeeklyDir $encRdW -MonthlyDir $encRdM -Filter 'ombor_redis_*.rdb.enc'
$aofRet = Protect-ArtifactEncrypted -SourcePath $latestAof.FullName -DestDailyDir $encRdD -WeeklyDir $encRdW -MonthlyDir $encRdM -Filter 'ombor_redis_aof_*.tar.gz.enc'

Update-BackupStatus @{
  encrypted = [ordered]@{
    status        = 'OK'
    algorithm     = 'AES-256-CBC + PBKDF2-SHA256 (100000 iter)'
    keyLocation   = $keyFile
    lastUpdatedAt = (Get-Date).ToString('o')
    pgEncFile     = (Join-Path $encPgD "$($latestPg.Name).enc")
    rdbEncFile    = (Join-Path $encRdD "$($latestRdb.Name).enc")
    aofEncFile    = (Join-Path $encRdD "$($latestAof.Name).enc")
    retentionPg   = [ordered]@{ daily = $pgRet.DailyCount; weekly = $pgRet.WeeklyCount; monthly = $pgRet.MonthlyCount }
    retentionRd   = [ordered]@{ daily = $rdbRet.DailyCount; weekly = $rdbRet.WeeklyCount; monthly = $rdbRet.MonthlyCount }
  }
}

Write-BackupLog -Message "Backup encryption OK (AES-256-CBC): $($latestPg.Name).enc, $($latestRdb.Name).enc, $($latestAof.Name).enc"
exit 0
