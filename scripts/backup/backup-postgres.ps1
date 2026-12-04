[CmdletBinding()]
param(
  [string]$ContainerName = 'ombor-postgres',
  [switch]$DryRunRetention
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'BackupCommon.psm1') -Force

$paths = Ensure-BackupLayout
$startTime = Get-Date
$ts = $startTime.ToString('yyyyMMdd_HHmmss')
$dumpFileName = "ombor_erp_${ts}.dump"
$hostDumpPath = Join-Path $paths.PgDaily $dumpFileName
$containerTmp = "/tmp/${dumpFileName}"

try {
  $creds = Get-DbCredentialsFromEnv
  Write-BackupLog -Message "Starting PostgreSQL custom-format backup for database '$($creds.Database)' (container: $ContainerName)..."

  & docker exec $ContainerName pg_isready -U $creds.User -d $creds.Database | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw "PostgreSQL container '$ContainerName' is not ready."
  }

  & docker exec -e "PGPASSWORD=$($creds.Password)" $ContainerName pg_dump `
    -U $creds.User -d $creds.Database -Fc --no-owner --no-acl -f $containerTmp
  if ($LASTEXITCODE -ne 0) {
    throw "pg_dump failed with exit code $LASTEXITCODE."
  }

  & docker cp "${ContainerName}:${containerTmp}" $hostDumpPath | Out-Null
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $hostDumpPath)) {
    throw "docker cp failed copying dump to $hostDumpPath."
  }

  & docker exec $ContainerName rm -f $containerTmp | Out-Null
  Protect-BackupDirectory -Path $paths.PgDaily

  $fileInfo = Get-Item $hostDumpPath
  if ($fileInfo.Length -le 0) {
    throw "Backup dump file is empty (0 bytes): $hostDumpPath"
  }

  # Verify actual host archive readability via pg_restore TOC listing
  $verifyTmp = "/tmp/verify_${dumpFileName}"
  & docker cp $hostDumpPath "${ContainerName}:${verifyTmp}" | Out-Null
  $tocOut = & docker exec $ContainerName pg_restore -l $verifyTmp 2>&1
  $tocExit = $LASTEXITCODE
  & docker exec $ContainerName rm -f $verifyTmp | Out-Null
  if ($tocExit -ne 0 -or @($tocOut).Count -lt 5) {
    throw "pg_restore integrity check failed (exit=$tocExit)."
  }

  $shaPath = Write-Sha256File -FilePath $hostDumpPath
  if (-not (Test-Sha256File -FilePath $hostDumpPath)) {
    throw "SHA-256 verification failed for $hostDumpPath."
  }

  $ret = Invoke-GfsRetention `
    -DailyDir $paths.PgDaily `
    -WeeklyDir $paths.PgWeekly `
    -MonthlyDir $paths.PgMonthly `
    -LatestArtifactPath $hostDumpPath `
    -ArtifactFilter 'ombor_erp_*.dump' `
    -KeepDaily 7 -KeepWeekly 4 -KeepMonthly 12 `
    -DryRun:$DryRunRetention

  $durationSec = [math]::Round(((Get-Date) - $startTime).TotalSeconds, 2)
  $sizeMb = [math]::Round($fileInfo.Length / 1MB, 3)

  Update-BackupStatus @{
    postgres = [ordered]@{
      status        = 'OK'
      lastSuccessAt = (Get-Date).ToString('o')
      file          = $hostDumpPath
      sha256File    = $shaPath
      sizeBytes     = $fileInfo.Length
      sizeMb        = $sizeMb
      tocEntries    = @($tocOut).Count
      durationSec   = $durationSec
      retention     = [ordered]@{
        daily   = $ret.DailyCount
        weekly  = $ret.WeeklyCount
        monthly = $ret.MonthlyCount
        pruned  = @($ret.Pruned)
      }
    }
  }

  Write-BackupLog -Message "PostgreSQL backup OK: $dumpFileName (${sizeMb} MB, $(@($tocOut).Count) TOC entries, ${durationSec}s). Retention D=$($ret.DailyCount)/7 W=$($ret.WeeklyCount)/4 M=$($ret.MonthlyCount)/12."
  exit 0
} catch {
  $errMsg = $_.Exception.Message
  & docker exec $ContainerName rm -f $containerTmp 2>$null | Out-Null
  if (Test-Path $hostDumpPath) {
    Remove-Item -Path $hostDumpPath -Force -ErrorAction SilentlyContinue
  }
  Update-BackupStatus @{
    postgres = [ordered]@{
      status      = 'FAILED'
      lastErrorAt = (Get-Date).ToString('o')
      error       = $errMsg
    }
  }
  Write-BackupLog -Level 'ERROR' -Message "PostgreSQL backup FAILED: $errMsg"
  exit 1
}
