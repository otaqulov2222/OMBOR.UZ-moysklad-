[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$AlertKey,
  [Parameter(Mandatory = $true)][ValidateSet('INFO', 'WARNING', 'CRITICAL')][string]$Severity,
  [Parameter(Mandatory = $true)][string]$Title,
  [Parameter(Mandatory = $true)][string]$Message,
  [int]$CooldownMinutes = 30,
  [switch]$LiveSend
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..')).Path 'backup\BackupCommon.psm1') -Force -DisableNameChecking

$paths = Get-BackupPaths
$alertLog = Join-Path $paths.LogsDir 'telegram-alerts.log'
$statePath = Join-Path $paths.StatusDir 'alert_state.json'
$secretConfig = Join-Path $env:LOCALAPPDATA 'OmborUz\telegram.env'

# Load alert deduplication/cooldown state
$state = @{}
if (Test-Path $statePath) {
  try {
    $rawObj = Get-Content -Path $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($prop in $rawObj.PSObject.Properties) {
      $state[$prop.Name] = $prop.Value
    }
  } catch {}
}

$now = Get-Date
if ($state.ContainsKey($AlertKey)) {
  try {
    $lastSent = [datetime]::Parse($state[$AlertKey])
    $elapsedMin = ($now - $lastSent).TotalMinutes
    if ($elapsedMin -lt $CooldownMinutes) {
      Write-BackupLog -LogFile $alertLog -Message "SUPPRESSED ($AlertKey, cooldown ${CooldownMinutes}m, elapsed=$([math]::Round($elapsedMin,1))m): $Title"
      return [pscustomobject]@{ status = 'SUPPRESSED_COOLDOWN'; alertKey = $AlertKey }
    }
  } catch {}
}

$hostLabel = $env:COMPUTERNAME
$tsText = $now.ToString('yyyy-MM-dd HH:mm:ss zzz')
$emoji = switch ($Severity) {
  'CRITICAL' { '[CRITICAL]' }
  'WARNING'  { '[WARNING]' }
  default    { '[INFO]' }
}
$payloadText = "$emoji Ombor.uz Server Alert ($hostLabel)`nTime: $tsText`nEvent: $Title`nDetails: $Message"

# Strictly block live outbound sends unless explicitly approved via -LiveSend AND configured externally
$botToken = $env:TELEGRAM_BOT_TOKEN
$chatId = $env:TELEGRAM_CHAT_ID
if ((-not $botToken -or -not $chatId) -and (Test-Path $secretConfig)) {
  foreach ($line in (Get-Content -Path $secretConfig -Encoding UTF8)) {
    $t = $line.Trim()
    if (-not $t -or $t.StartsWith('#')) { continue }
    if ($t -match '^TELEGRAM_BOT_TOKEN\s*=\s*"?([^"\r\n]+)"?') { $botToken = $Matches[1].Trim() }
    if ($t -match '^TELEGRAM_CHAT_ID\s*=\s*"?([^"\r\n]+)"?') { $chatId = $Matches[1].Trim() }
  }
}

if (-not $LiveSend) {
  Write-BackupLog -LogFile $alertLog -Level 'WARN' -Message "DRY-RUN (no live send without approval) [$Severity] $Title -> $Message"
  return [pscustomobject]@{
    status   = 'DRY_RUN_LOGGED'
    alertKey = $AlertKey
    severity = $Severity
    title    = $Title
    preview  = $payloadText
  }
}

if (-not $botToken -or -not $chatId) {
  Write-BackupLog -LogFile $alertLog -Level 'WARN' -Message "NOT_CONFIGURED (missing TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID in $secretConfig or env) [$Severity] $Title"
  return [pscustomobject]@{
    status   = 'NOT_CONFIGURED'
    alertKey = $AlertKey
    severity = $Severity
    title    = $Title
  }
}

$uri = "https://api.telegram.org/bot${botToken}/sendMessage"
$body = @{
  chat_id    = $chatId
  text       = $payloadText
  parse_mode = 'HTML'
} | ConvertTo-Json -Compress

$resp = Invoke-RestMethod -Uri $uri -Method Post -ContentType 'application/json; charset=utf-8' -Body $body -TimeoutSec 10
$state[$AlertKey] = $now.ToString('o')
Set-Content -Path $statePath -Value ($state | ConvertTo-Json -Depth 4) -Encoding UTF8
Write-BackupLog -LogFile $alertLog -Message "SENT live Telegram alert [$Severity] $Title (ok=$($resp.ok))"

return [pscustomobject]@{
  status   = 'SENT'
  alertKey = $AlertKey
  severity = $Severity
  ok       = [bool]$resp.ok
}
