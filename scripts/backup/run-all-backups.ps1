[CmdletBinding()]
param([switch]$DryRunRetention)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'BackupCommon.psm1') -Force

Ensure-BackupLayout | Out-Null
Write-BackupLog -Message '=== Starting coordinated Ombor.uz PostgreSQL + Redis backup run ==='

$pgArgs = @{}
if ($DryRunRetention) { $pgArgs.DryRunRetention = $true }

& (Join-Path $PSScriptRoot 'backup-postgres.ps1') @pgArgs
$pgExit = $LASTEXITCODE

& (Join-Path $PSScriptRoot 'backup-redis.ps1') @pgArgs
$redisExit = $LASTEXITCODE

if ($pgExit -ne 0 -or $redisExit -ne 0) {
  Write-BackupLog -Level 'ERROR' -Message "Backup suite finished with failures (pgExit=$pgExit, redisExit=$redisExit)."
  exit 1
}

& (Join-Path $PSScriptRoot 'encrypt-backup.ps1') @pgArgs
if ($LASTEXITCODE -ne 0) {
  Write-BackupLog -Level 'ERROR' -Message "Backup encryption failed (exit=$LASTEXITCODE)."
  exit 1
}

& (Join-Path $PSScriptRoot 'sync-offsite-gdrive.ps1')
if ($LASTEXITCODE -ne 0) {
  Write-BackupLog -Level 'ERROR' -Message "Offsite sync failed (exit=$LASTEXITCODE)."
  exit 1
}

Write-BackupLog -Message '=== Coordinated PostgreSQL + Redis backup, encryption & offsite step completed cleanly ==='
exit 0
