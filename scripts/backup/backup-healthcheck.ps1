[CmdletBinding()]
param(
  [int]$MaxAgeHours = 26,
  [switch]$Json
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'BackupCommon.psm1') -Force

$paths = Get-BackupPaths
$issues = @()

if (-not (Test-Path $paths.StatusJson)) {
  $issues += "Status file missing: $($paths.StatusJson)"
}

$status = $null
if (Test-Path $paths.StatusJson) {
  $status = Get-Content -Path $paths.StatusJson -Raw -Encoding UTF8 | ConvertFrom-Json
}

$pgAgeHours = $null
$redisAgeHours = $null
$pgValid = $false
$redisValid = $false

if ($status -and $status.postgres -and $status.postgres.status -eq 'OK') {
  $pgTime = [datetime]::Parse($status.postgres.lastSuccessAt)
  $pgAgeHours = [math]::Round(((Get-Date) - $pgTime).TotalHours, 2)
  if ($pgAgeHours -gt $MaxAgeHours) {
    $issues += "PostgreSQL backup is stale (${pgAgeHours}h > ${MaxAgeHours}h)"
  }
  $pgFile = $status.postgres.file
  if (-not (Test-Sha256File -FilePath $pgFile)) {
    $issues += "PostgreSQL SHA-256 check failed or file missing: $pgFile"
  } else {
    $pgValid = $true
  }
} else {
  $issues += "PostgreSQL last backup status is not OK."
}

if ($status -and $status.redis -and $status.redis.status -eq 'OK') {
  $rTime = [datetime]::Parse($status.redis.lastSuccessAt)
  $redisAgeHours = [math]::Round(((Get-Date) - $rTime).TotalHours, 2)
  if ($redisAgeHours -gt $MaxAgeHours) {
    $issues += "Redis backup is stale (${redisAgeHours}h > ${MaxAgeHours}h)"
  }
  $rdbOk = Test-Sha256File -FilePath $status.redis.rdbFile
  $aofOk = Test-Sha256File -FilePath $status.redis.aofArchiveFile
  if (-not ($rdbOk -and $aofOk)) {
    $issues += "Redis SHA-256 check failed for RDB or AOF archive."
  } else {
    $redisValid = $true
  }
} else {
  $issues += "Redis last backup status is not OK."
}

# Check live containers health
$pgHealthy = $false
$redisHealthy = $false
$redisAofLive = 'unknown'
try {
  $pgH = (& docker inspect ombor-postgres --format "{{.State.Health.Status}}" 2>$null).Trim()
  $pgHealthy = ($pgH -eq 'healthy')
  if (-not $pgHealthy) { $issues += "ombor-postgres health=$pgH" }
} catch { $issues += "Cannot inspect ombor-postgres" }

try {
  $rH = (& docker inspect ombor-redis --format "{{.State.Health.Status}}" 2>$null).Trim()
  $redisHealthy = ($rH -eq 'healthy')
  $aofRaw = @(& docker exec ombor-redis redis-cli CONFIG GET appendonly 2>$null)
  if ($aofRaw.Count -ge 2) { $redisAofLive = $aofRaw[1].Trim() }
  if (-not $redisHealthy -or $redisAofLive -ne 'yes') {
    $issues += "ombor-redis health=$rH appendonly=$redisAofLive"
  }
} catch { $issues += "Cannot inspect ombor-redis" }

$overall = if ($issues.Count -eq 0) { 'HEALTHY' } else { 'UNHEALTHY' }

$report = [ordered]@{
  checkedAt      = (Get-Date).ToString('o')
  overallStatus  = $overall
  maxAgeHours    = $MaxAgeHours
  postgres       = [ordered]@{
    containerHealthy = $pgHealthy
    lastSuccessAt    = if ($status.postgres) { $status.postgres.lastSuccessAt } else { $null }
    ageHours         = $pgAgeHours
    sizeMb           = if ($status.postgres) { $status.postgres.sizeMb } else { $null }
    checksumValid    = $pgValid
    file             = if ($status.postgres) { $status.postgres.file } else { $null }
  }
  redis          = [ordered]@{
    containerHealthy = $redisHealthy
    liveAppendOnly   = $redisAofLive
    lastSuccessAt    = if ($status.redis) { $status.redis.lastSuccessAt } else { $null }
    ageHours         = $redisAgeHours
    totalBytes       = if ($status.redis) { $status.redis.totalBytes } else { $null }
    checksumValid    = $redisValid
    rdbFile          = if ($status.redis) { $status.redis.rdbFile } else { $null }
    aofArchiveFile   = if ($status.redis) { $status.redis.aofArchiveFile } else { $null }
  }
  issues         = $issues
}

if ($Json) {
  $report | ConvertTo-Json -Depth 5
} else {
  Write-Host "=== OMBOR.UZ BACKUP HEALTH CHECK ==="
  Write-Host "Status         : $overall"
  Write-Host "PostgreSQL     : live=$pgHealthy | age=${pgAgeHours}h | size=$($report.postgres.sizeMb) MB | sha256=$pgValid"
  Write-Host "Redis          : live=$redisHealthy (AOF=$redisAofLive) | age=${redisAgeHours}h | bytes=$($report.redis.totalBytes) | sha256=$redisValid"
  if ($issues.Count -gt 0) {
    Write-Host "Issues:"
    foreach ($i in $issues) { Write-Host "  - $i" }
  }
}

if ($overall -ne 'HEALTHY') { exit 1 }
exit 0
