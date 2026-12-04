[CmdletBinding()]
param(
  [string]$ContainerName = 'ombor-redis',
  [switch]$DryRunRetention
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'BackupCommon.psm1') -Force

$paths = Ensure-BackupLayout
$startTime = Get-Date
$ts = $startTime.ToString('yyyyMMdd_HHmmss')
$rdbName = "ombor_redis_${ts}.rdb"
$aofTarName = "ombor_redis_aof_${ts}.tar.gz"
$hostRdbPath = Join-Path $paths.RedisDaily $rdbName
$hostAofPath = Join-Path $paths.RedisDaily $aofTarName
$containerAofTar = "/tmp/${aofTarName}"

try {
  Write-BackupLog -Message "Starting Redis snapshot & AOF backup (container: $ContainerName)..."

  $pong = (& docker exec $ContainerName redis-cli ping 2>&1).Trim()
  if ($LASTEXITCODE -ne 0 -or $pong -ne 'PONG') {
    throw "Redis container '$ContainerName' is unhealthy (ping='$pong')."
  }

  $cfgRaw = & docker exec $ContainerName redis-cli CONFIG GET appendonly appendfsync
  $cfgLines = @($cfgRaw | ForEach-Object { $_.Trim() })
  $appendonlyVal = ''; $fsyncVal = ''
  for ($i = 0; $i -lt $cfgLines.Count - 1; $i += 2) {
    if ($cfgLines[$i] -eq 'appendonly') { $appendonlyVal = $cfgLines[$i + 1] }
    if ($cfgLines[$i] -eq 'appendfsync') { $fsyncVal = $cfgLines[$i + 1] }
  }
  if ($appendonlyVal -ne 'yes') {
    throw "Redis AOF is NOT enabled (appendonly=$appendonlyVal)."
  }

  $lastSaveBefore = (& docker exec $ContainerName redis-cli LASTSAVE).Trim()
  $bgOut = (& docker exec $ContainerName redis-cli BGSAVE 2>&1).Trim()
  if ($LASTEXITCODE -ne 0) {
    throw "Redis BGSAVE failed: $bgOut"
  }

  # Wait up to 60s for BGSAVE to complete and LASTSAVE to advance
  $deadline = (Get-Date).AddSeconds(60)
  $completed = $false
  while ((Get-Date) -lt $deadline) {
    $persistInfo = (& docker exec $ContainerName redis-cli INFO persistence) -join "`n"
    $inProgress = ($persistInfo -match 'rdb_bgsave_in_progress:1')
    $lastSaveNow = (& docker exec $ContainerName redis-cli LASTSAVE).Trim()
    if (-not $inProgress -and ($lastSaveNow -ne $lastSaveBefore -or ($persistInfo -match 'rdb_last_bgsave_status:ok'))) {
      if ($persistInfo -match 'rdb_last_bgsave_status:err') {
        throw "Redis BGSAVE reported error status."
      }
      $completed = $true
      break
    }
    Start-Sleep -Milliseconds 300
  }
  if (-not $completed) {
    throw "Timed out waiting for Redis BGSAVE completion."
  }

  $persistAfter = (& docker exec $ContainerName redis-cli INFO persistence) -join "`n"
  $aofOk = ($persistAfter -match 'aof_enabled:1') -and ($persistAfter -match 'aof_last_write_status:ok')
  if (-not $aofOk) {
    throw "Redis AOF health check failed after snapshot."
  }

  # Copy RDB snapshot out
  & docker cp "${ContainerName}:/data/dump.rdb" $hostRdbPath | Out-Null
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $hostRdbPath)) {
    throw "Failed to copy /data/dump.rdb from '$ContainerName'."
  }

  # Tar & copy multi-part AOF directory consistently
  & docker exec $ContainerName sh -c "tar -czf $containerAofTar -C /data appendonlydir" | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to archive /data/appendonlydir."
  }
  & docker cp "${ContainerName}:${containerAofTar}" $hostAofPath | Out-Null
  & docker exec $ContainerName rm -f $containerAofTar | Out-Null
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $hostAofPath)) {
    throw "Failed to copy AOF archive to $hostAofPath."
  }

  Protect-BackupDirectory -Path $paths.RedisDaily

  # Verify integrity of RDB and AOF via Redis native checkers
  $rdbCheck = & docker exec $ContainerName redis-check-rdb /data/dump.rdb 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "redis-check-rdb failed: $($rdbCheck -join ' ')"
  }

  $aofCheck = & docker exec $ContainerName redis-check-aof /data/appendonlydir/appendonly.aof.manifest 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "redis-check-aof failed: $($aofCheck -join ' ')"
  }

  $rdbInfo = Get-Item $hostRdbPath
  $aofInfo = Get-Item $hostAofPath
  if ($rdbInfo.Length -le 0 -or $aofInfo.Length -le 0) {
    throw "Empty Redis backup artifact detected (rdb=$($rdbInfo.Length), aof=$($aofInfo.Length))."
  }

  $rdbSha = Write-Sha256File -FilePath $hostRdbPath
  $aofSha = Write-Sha256File -FilePath $hostAofPath
  if (-not (Test-Sha256File -FilePath $hostRdbPath) -or -not (Test-Sha256File -FilePath $hostAofPath)) {
    throw "SHA-256 verification failed for Redis backup artifacts."
  }

  # Retention for RDB and AOF archives independently
  $retRdb = Invoke-GfsRetention `
    -DailyDir $paths.RedisDaily -WeeklyDir $paths.RedisWeekly -MonthlyDir $paths.RedisMonthly `
    -LatestArtifactPath $hostRdbPath -ArtifactFilter 'ombor_redis_*.rdb' `
    -KeepDaily 7 -KeepWeekly 4 -KeepMonthly 12 -DryRun:$DryRunRetention

  $retAof = Invoke-GfsRetention `
    -DailyDir $paths.RedisDaily -WeeklyDir $paths.RedisWeekly -MonthlyDir $paths.RedisMonthly `
    -LatestArtifactPath $hostAofPath -ArtifactFilter 'ombor_redis_aof_*.tar.gz' `
    -KeepDaily 7 -KeepWeekly 4 -KeepMonthly 12 -DryRun:$DryRunRetention

  $durationSec = [math]::Round(((Get-Date) - $startTime).TotalSeconds, 2)
  $totalBytes = $rdbInfo.Length + $aofInfo.Length

  Update-BackupStatus @{
    redis = [ordered]@{
      status         = 'OK'
      lastSuccessAt  = (Get-Date).ToString('o')
      rdbFile        = $hostRdbPath
      aofArchiveFile = $hostAofPath
      rdbSha256      = $rdbSha
      aofSha256      = $aofSha
      rdbBytes       = $rdbInfo.Length
      aofBytes       = $aofInfo.Length
      totalBytes     = $totalBytes
      aofEnabled     = $true
      appendfsync    = $fsyncVal
      durationSec    = $durationSec
      retention      = [ordered]@{
        daily   = $retRdb.DailyCount
        weekly  = $retRdb.WeeklyCount
        monthly = $retRdb.MonthlyCount
        pruned  = @($retRdb.Pruned + $retAof.Pruned)
      }
    }
  }

  Write-BackupLog -Message "Redis backup OK: $rdbName ($($rdbInfo.Length) B) + $aofTarName ($($aofInfo.Length) B), AOF=$appendonlyVal/$fsyncVal (${durationSec}s)."
  exit 0
} catch {
  $errMsg = $_.Exception.Message
  & docker exec $ContainerName rm -f $containerAofTar 2>$null | Out-Null
  foreach ($f in @($hostRdbPath, $hostAofPath)) {
    if (Test-Path $f) { Remove-Item -Path $f -Force -ErrorAction SilentlyContinue }
  }
  Update-BackupStatus @{
    redis = [ordered]@{
      status      = 'FAILED'
      lastErrorAt = (Get-Date).ToString('o')
      error       = $errMsg
    }
  }
  Write-BackupLog -Level 'ERROR' -Message "Redis backup FAILED: $errMsg"
  exit 1
}
