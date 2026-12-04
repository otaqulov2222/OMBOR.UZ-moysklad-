[CmdletBinding()]
param(
  [int]$DiskWarnPct = 85,
  [int]$DiskCritPct = 92,
  [int]$CpuWarnPct = 90,
  [int]$RamWarnPct = 90,
  [int]$BackupMaxAgeHours = 26,
  [switch]$LiveAlerts,
  [switch]$Json
)

$ErrorActionPreference = 'Stop'
$scriptsRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Import-Module (Join-Path $scriptsRoot 'backup\BackupCommon.psm1') -Force -DisableNameChecking

$paths = Ensure-BackupLayout
$monitorLog = Join-Path $paths.LogsDir 'server-monitor.log'
$healthJsonPath = Join-Path $paths.StatusDir 'server_health.json'
$alertScript = Join-Path $PSScriptRoot 'telegram-alert.ps1'

# 1. Host CPU, RAM, Disk
$os = Get-CimInstance Win32_OperatingSystem
$totalRamGb = [math]::Round($os.TotalVisibleMemorySize / 1MB, 2)
$freeRamGb = [math]::Round($os.FreePhysicalMemory / 1MB, 2)
$ramUsedPct = [math]::Round((($os.TotalVisibleMemorySize - $os.FreePhysicalMemory) / $os.TotalVisibleMemorySize) * 100, 2)

$cpuObjs = @(Get-CimInstance Win32_Processor)
$cpuPct = if ($cpuObjs.Count -gt 0 -and $null -ne $cpuObjs[0].LoadPercentage) {
  [math]::Round((($cpuObjs | Measure-Object -Property LoadPercentage -Average).Average), 2)
} else { 0 }

$disks = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object {
  $usedPct = if ($_.Size -gt 0) { [math]::Round((($_.Size - $_.FreeSpace) / $_.Size) * 100, 2) } else { 0 }
  [pscustomobject]@{
    drive   = $_.DeviceID
    totalGb = [math]::Round($_.Size / 1GB, 2)
    freeGb  = [math]::Round($_.FreeSpace / 1GB, 2)
    usedPct = $usedPct
  }
})

# 2. Docker & DB/Cache Health
$containers = @{}
foreach ($c in @('ombor-postgres', 'ombor-redis')) {
  $st = (& docker inspect $c --format '{{.State.Status}}|{{.State.Health.Status}}' 2>$null)
  if ($LASTEXITCODE -eq 0 -and $st) {
    $parts = $st.Trim().Split('|')
    $containers[$c] = [ordered]@{ state = $parts[0]; health = $parts[1]; ok = ($parts[0] -eq 'running' -and $parts[1] -eq 'healthy') }
  } else {
    $containers[$c] = [ordered]@{ state = 'missing'; health = 'unknown'; ok = $false }
  }
}

$creds = Get-DbCredentialsFromEnv
$pgReady = $false
try {
  & docker exec ombor-postgres pg_isready -U $creds.User -d $creds.Database 2>$null | Out-Null
  $pgReady = ($LASTEXITCODE -eq 0)
} catch {}

$redisPong = $false
$redisAof = 'unknown'
try {
  $pong = (& docker exec ombor-redis redis-cli ping 2>$null).Trim()
  $redisPong = ($pong -eq 'PONG')
  $aofCfg = @(& docker exec ombor-redis redis-cli CONFIG GET appendonly 2>$null)
  if ($aofCfg.Count -ge 2) { $redisAof = $aofCfg[1].Trim() }
} catch {}

# 3. Local Web/API/Nginx listeners
function Test-PortListen {
  param([int]$Port)
  $hit = @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
  return ($hit.Count -gt 0)
}

$nginxSvc = @(Get-Service -Name 'Nginx*' -ErrorAction SilentlyContinue)
$nginxStatus = if ($nginxSvc.Count -gt 0) {
  $running = @($nginxSvc | Where-Object { $_.Status -eq 'Running' }).Count
  [ordered]@{ installed = $true; services = $nginxSvc.Count; running = $running; port80 = (Test-PortListen 80); port443 = (Test-PortListen 443) }
} else {
  [ordered]@{ installed = $false; services = 0; running = 0; port80 = (Test-PortListen 80); port443 = (Test-PortListen 443) }
}

$apiHttpOk = $false
try {
  $resp = Invoke-WebRequest -Uri 'http://127.0.0.1:4000/health' -UseBasicParsing -TimeoutSec 3
  $apiHttpOk = ($resp.StatusCode -eq 200)
} catch {}

$webPortUp = Test-PortListen 5173

# 4. Backup Freshness & Integrity
$backupStatus = $null
try {
  $bJson = & (Join-Path $scriptsRoot 'backup\backup-healthcheck.ps1') -MaxAgeHours $BackupMaxAgeHours -Json
  $backupStatus = $bJson | ConvertFrom-Json
} catch {
  $backupStatus = [pscustomobject]@{ overallStatus = 'UNHEALTHY'; issues = @($_.Exception.Message) }
}

# 5. Evaluate Alert Rules
$alertsTriggered = @()
function Add-MonitorAlert {
  param([string]$Key, [string]$Severity, [string]$Title, [string]$Msg)
  $res = & $alertScript -AlertKey $Key -Severity $Severity -Title $Title -Message $Msg -LiveSend:$LiveAlerts
  return [pscustomobject]@{ key = $Key; severity = $Severity; title = $Title; message = $Msg; delivery = $res.status }
}

foreach ($cName in $containers.Keys) {
  if (-not $containers[$cName].ok) {
    $alertsTriggered += Add-MonitorAlert -Key "container_$cName" -Severity 'CRITICAL' `
      -Title "Container Failure: $cName" `
      -Msg "Container $cName state=$($containers[$cName].state) health=$($containers[$cName].health)"
  }
}

if (-not $pgReady) {
  $alertsTriggered += Add-MonitorAlert -Key 'db_postgres_down' -Severity 'CRITICAL' `
    -Title 'PostgreSQL Unavailable' -Msg "pg_isready failed for database '$($creds.Database)' on ombor-postgres"
}
if (-not $redisPong -or $redisAof -ne 'yes') {
  $alertsTriggered += Add-MonitorAlert -Key 'redis_unhealthy' -Severity 'CRITICAL' `
    -Title 'Redis Degraded / Unavailable' -Msg "ombor-redis ping=$redisPong, appendonly=$redisAof"
}
if ($backupStatus.overallStatus -ne 'HEALTHY') {
  $alertsTriggered += Add-MonitorAlert -Key 'backup_unhealthy' -Severity 'CRITICAL' `
    -Title 'Backup Verification Failed / Stale' -Msg (($backupStatus.issues -join '; '))
}
foreach ($d in $disks) {
  if ($d.usedPct -ge $DiskCritPct) {
    $alertsTriggered += Add-MonitorAlert -Key "disk_$($d.drive)" -Severity 'CRITICAL' `
      -Title "Disk Critical ($($d.drive))" -Msg "Drive $($d.drive) is at $($d.usedPct)% used ($($d.freeGb) GB free of $($d.totalGb) GB; threshold >=${DiskCritPct}%)"
  } elseif ($d.usedPct -ge $DiskWarnPct) {
    $alertsTriggered += Add-MonitorAlert -Key "disk_$($d.drive)" -Severity 'WARNING' `
      -Title "Disk Warning ($($d.drive))" -Msg "Drive $($d.drive) is at $($d.usedPct)% used ($($d.freeGb) GB free; threshold >=${DiskWarnPct}%)"
  }
}
if ($cpuPct -ge $CpuWarnPct -or $ramUsedPct -ge $RamWarnPct) {
  $alertsTriggered += Add-MonitorAlert -Key 'resource_exhaustion' -Severity 'WARNING' `
    -Title 'Server Resource Exhaustion' -Msg "CPU=${cpuPct}% (limit ${CpuWarnPct}%), RAM=${ramUsedPct}% (limit ${RamWarnPct}%)"
}

$overallState = if (@($alertsTriggered | Where-Object { $_.severity -eq 'CRITICAL' }).Count -gt 0) {
  'CRITICAL'
} elseif ($alertsTriggered.Count -gt 0) {
  'WARNING'
} else {
  'HEALTHY'
}

$snapshot = [ordered]@{
  checkedAt      = (Get-Date).ToString('o')
  overallStatus  = $overallState
  host           = [ordered]@{
    cpuLoadPct = $cpuPct
    ramTotalGb = $totalRamGb
    ramFreeGb  = $freeRamGb
    ramUsedPct = $ramUsedPct
    disks      = $disks
  }
  containers     = $containers
  services       = [ordered]@{
    postgresReady = $pgReady
    redisPing     = $redisPong
    redisAof      = $redisAof
    apiHealth200  = $apiHttpOk
    webVitePort   = $webPortUp
    nginx         = $nginxStatus
  }
  backup         = $backupStatus
  alerts         = $alertsTriggered
}

Set-Content -Path $healthJsonPath -Value ($snapshot | ConvertTo-Json -Depth 6) -Encoding UTF8
Write-BackupLog -LogFile $monitorLog -Level $(if ($overallState -eq 'HEALTHY') { 'INFO' } else { 'WARN' }) `
  -Message "Monitor status=$overallState CPU=${cpuPct}% RAM=${ramUsedPct}% Disk=$($disks[0].usedPct)% PG=$pgReady Redis=$redisPong/$redisAof Backup=$($backupStatus.overallStatus) Alerts=$($alertsTriggered.Count)"

if ($Json) {
  $snapshot | ConvertTo-Json -Depth 6
} else {
  Write-Host "=== OMBOR.UZ SERVER HEALTH MONITOR ==="
  Write-Host "Overall Status : $overallState"
  Write-Host "CPU / RAM      : CPU=${cpuPct}% | RAM=${ramUsedPct}% (${freeRamGb} GB free / ${totalRamGb} GB)"
  foreach ($d in $disks) {
    Write-Host "Disk $($d.drive)         : $($d.usedPct)% used ($($d.freeGb) GB free / $($d.totalGb) GB)"
  }
  Write-Host "Containers     : PG=$($containers['ombor-postgres'].health) | Redis=$($containers['ombor-redis'].health) (AOF=$redisAof)"
  Write-Host "Endpoints      : API(4000)=$apiHttpOk | Web(5173)=$webPortUp | NginxSvc=$($nginxStatus.running)/$($nginxStatus.services) (ports 80=$($nginxStatus.port80), 443=$($nginxStatus.port443))"
  Write-Host "Backup         : $($backupStatus.overallStatus)"
  Write-Host "Alerts Raised  : $($alertsTriggered.Count)"
}

exit 0
