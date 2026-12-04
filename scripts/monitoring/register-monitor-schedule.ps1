[CmdletBinding()]
param(
  [string]$TaskName = 'OmborUz_Server_Monitor',
  [int]$IntervalMinutes = 5
)

$ErrorActionPreference = 'Stop'
$scriptPath = (Resolve-Path (Join-Path $PSScriptRoot 'server-monitor.ps1')).Path
$action = "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$scriptPath`""

Write-Host "Prepared monitoring schedule command (every ${IntervalMinutes}m):"
Write-Host "schtasks /Create /F /SC MINUTE /MO $IntervalMinutes /TN $TaskName /TR `"$action`""
