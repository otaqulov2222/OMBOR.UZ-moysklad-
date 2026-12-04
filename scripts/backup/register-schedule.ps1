[CmdletBinding()]
param(
  [string]$TaskName = 'OmborUz_Daily_Backup',
  [string]$RunTime = '02:30',
  [switch]$UnattendedSystem
)

$ErrorActionPreference = 'Stop'
$scriptPath = (Resolve-Path (Join-Path $PSScriptRoot 'run-all-backups.ps1')).Path
$action = "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$scriptPath`""

if ($UnattendedSystem) {
  Write-Host "Registering unattended SYSTEM Scheduled Task '$TaskName' daily at $RunTime (requires elevated Administrator shell)..."
  & schtasks /Create /F /SC DAILY /TN $TaskName /TR $action /ST $RunTime /RU "NT AUTHORITY\SYSTEM" /RL HIGHEST
} else {
  Write-Host "Registering Windows Scheduled Task '$TaskName' daily at $RunTime..."
  & schtasks /Create /F /SC DAILY /TN $TaskName /TR $action /ST $RunTime
}
if ($LASTEXITCODE -ne 0) {
  throw "Failed to register scheduled task '$TaskName' (exit=$LASTEXITCODE)."
}

& schtasks /Query /TN $TaskName /V /FO LIST
