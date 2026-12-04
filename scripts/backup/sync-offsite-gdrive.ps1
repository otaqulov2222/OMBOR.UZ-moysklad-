[CmdletBinding()]
param(
  [string]$RemoteTarget = 'gdrive:OmborUz-Backups',
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'BackupCommon.psm1') -Force -DisableNameChecking

$paths = Ensure-BackupLayout
$encDir = Join-Path $paths.BaseDir 'encrypted'

$rclone = Get-Command rclone -ErrorAction SilentlyContinue
if (-not $rclone) {
  Update-BackupStatus @{
    offsite = [ordered]@{
      provider = 'Google Drive (rclone)'
      status   = 'NOT_CONFIGURED'
      reason   = 'rclone CLI not installed on host'
      checkedAt = (Get-Date).ToString('o')
      source   = $encDir
      target   = $RemoteTarget
    }
  }
  Write-BackupLog -Level 'WARN' -Message "Offsite Google Drive sync skipped: rclone CLI NOT_CONFIGURED. Only encrypted dir ($encDir) will be synced once configured."
  exit 0
}

# Check configured rclone remote name before attempting upload
$remoteName = ($RemoteTarget.Split(':')[0])
$remotes = @(& rclone listremotes 2>$null | ForEach-Object { $_.Trim().TrimEnd(':') })
if ($remoteName -notin $remotes) {
  Update-BackupStatus @{
    offsite = [ordered]@{
      provider = 'Google Drive (rclone)'
      status   = 'NOT_CONFIGURED'
      reason   = "rclone remote '$remoteName' not configured"
      checkedAt = (Get-Date).ToString('o')
    }
  }
  Write-BackupLog -Level 'WARN' -Message "Offsite Google Drive sync skipped: rclone remote '$remoteName' NOT_CONFIGURED."
  exit 0
}

$args = @('sync', $encDir, $RemoteTarget, '--checksum', '--transfers', '2', '--fast-list')
if ($DryRun) { $args += '--dry-run' }

& rclone @args
if ($LASTEXITCODE -ne 0) {
  Update-BackupStatus @{
    offsite = [ordered]@{
      provider = 'Google Drive (rclone)'
      status   = 'FAILED'
      lastErrorAt = (Get-Date).ToString('o')
      target   = $RemoteTarget
    }
  }
  throw "rclone offsite sync failed (exit=$LASTEXITCODE)."
}

Update-BackupStatus @{
  offsite = [ordered]@{
    provider     = 'Google Drive (rclone)'
    status       = $(if ($DryRun) { 'DRY_RUN_OK' } else { 'OK' })
    lastSyncedAt = (Get-Date).ToString('o')
    target       = $RemoteTarget
  }
}
Write-BackupLog -Message "Offsite Google Drive encrypted sync finished ($(if($DryRun){'DRY-RUN'}else{'LIVE'}) -> $RemoteTarget)."
exit 0
