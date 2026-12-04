Set-StrictMode -Version Latest

function Get-OmborRoot {
  return (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
}

function Get-BackupPaths {
  $root = Get-OmborRoot
  $base = Join-Path $root 'backups'
  return [pscustomobject]@{
    Root            = $root
    BaseDir         = $base
    PgDaily         = Join-Path $base 'postgres\daily'
    PgWeekly        = Join-Path $base 'postgres\weekly'
    PgMonthly       = Join-Path $base 'postgres\monthly'
    RedisDaily      = Join-Path $base 'redis\daily'
    RedisWeekly     = Join-Path $base 'redis\weekly'
    RedisMonthly    = Join-Path $base 'redis\monthly'
    LogsDir         = Join-Path $base 'logs'
    StatusDir       = Join-Path $base 'status'
    MainLog         = Join-Path $base 'logs\backup.log'
    ErrorLog        = Join-Path $base 'logs\backup-errors.log'
    RestoreLog      = Join-Path $base 'logs\restore-test.log'
    StatusJson      = Join-Path $base 'status\last_backup.json'
    RestoreJson     = Join-Path $base 'status\last_restore_test.json'
    EnvFile         = Join-Path $root '.env'
  }
}

function Protect-BackupDirectory {
  param([Parameter(Mandatory = $true)][string]$Path)
  if (-not (Test-Path $Path)) {
    New-Item -ItemType Directory -Path $Path -Force | Out-Null
  }
  # Restrict ACL to current user & SYSTEM only (disable inheritance)
  $user = $env:USERNAME
  & icacls $Path /inheritance:r /grant:r "${user}:(OI)(CI)F" "SYSTEM:(OI)(CI)F" | Out-Null
}

function Ensure-BackupLayout {
  $p = Get-BackupPaths
  foreach ($dir in @(
    $p.BaseDir, $p.PgDaily, $p.PgWeekly, $p.PgMonthly,
    $p.RedisDaily, $p.RedisWeekly, $p.RedisMonthly,
    $p.LogsDir, $p.StatusDir
  )) {
    Protect-BackupDirectory -Path $dir
  }
  return $p
}

function Write-BackupLog {
  param(
    [Parameter(Mandatory = $true)][string]$Message,
    [ValidateSet('INFO', 'WARN', 'ERROR')][string]$Level = 'INFO',
    [string]$LogFile
  )
  $p = Get-BackupPaths
  if (-not $LogFile) { $LogFile = $p.MainLog }
  $dir = Split-Path -Parent $LogFile
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  $ts = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss zzz')
  $line = "[$ts] [$Level] $Message"
  Add-Content -Path $LogFile -Value $line -Encoding UTF8
  if ($Level -eq 'ERROR' -and $LogFile -ne $p.ErrorLog) {
    Add-Content -Path $p.ErrorLog -Value $line -Encoding UTF8
  }
  Write-Host $line
}

function Get-DbCredentialsFromEnv {
  $p = Get-BackupPaths
  if (-not (Test-Path $p.EnvFile)) {
    throw ".env file not found at $($p.EnvFile); refusing to use hardcoded credentials."
  }
  $lines = Get-Content -Path $p.EnvFile -Encoding UTF8
  $dbUrl = $null
  foreach ($raw in $lines) {
    $line = $raw.Trim()
    if (-not $line -or $line.StartsWith('#')) { continue }
    if ($line -match '^DATABASE_URL\s*=\s*"?([^"\r\n]+)"?') {
      $dbUrl = $Matches[1].Trim()
      break
    }
  }
  if (-not $dbUrl) {
    throw "DATABASE_URL missing in .env; refusing hardcoded fallback."
  }
  $uri = [System.Uri]$dbUrl
  $userInfo = $uri.UserInfo.Split(':', 2)
  $dbName = $uri.AbsolutePath.TrimStart('/')
  return [pscustomobject]@{
    User     = [System.Uri]::UnescapeDataString($userInfo[0])
    Password = if ($userInfo.Length -gt 1) { [System.Uri]::UnescapeDataString($userInfo[1]) } else { '' }
    Database = $dbName
    Host     = $uri.Host
    Port     = $uri.Port
  }
}

function Write-Sha256File {
  param([Parameter(Mandatory = $true)][string]$FilePath)
  $hash = (Get-FileHash -Path $FilePath -Algorithm SHA256).Hash.ToLowerInvariant()
  $name = Split-Path -Leaf $FilePath
  $shaPath = "${FilePath}.sha256"
  Set-Content -Path $shaPath -Value "$hash  $name" -Encoding ASCII
  return $shaPath
}

function Test-Sha256File {
  param([Parameter(Mandatory = $true)][string]$FilePath)
  $shaPath = "${FilePath}.sha256"
  if (-not (Test-Path $FilePath) -or -not (Test-Path $shaPath)) { return $false }
  $expected = ((Get-Content -Path $shaPath -TotalCount 1).Trim() -split '\s+')[0].ToLowerInvariant()
  $actual = (Get-FileHash -Path $FilePath -Algorithm SHA256).Hash.ToLowerInvariant()
  return ($expected -eq $actual)
}

function Invoke-GfsRetention {
  param(
    [Parameter(Mandatory = $true)][string]$DailyDir,
    [Parameter(Mandatory = $true)][string]$WeeklyDir,
    [Parameter(Mandatory = $true)][string]$MonthlyDir,
    [Parameter(Mandatory = $true)][string]$LatestArtifactPath,
    [Parameter(Mandatory = $true)][string]$ArtifactFilter,
    [int]$KeepDaily = 7,
    [int]$KeepWeekly = 4,
    [int]$KeepMonthly = 12,
    [string[]]$CompanionSuffixes = @('.sha256'),
    [switch]$DryRun
  )

  $now = Get-Date
  $weekKey = $now.ToString('yyyy') + '-W' + (Get-Date $now -UFormat '%V').PadLeft(2, '0')
  $monthKey = $now.ToString('yyyy-MM')

  $leafName = Split-Path -Leaf $LatestArtifactPath
  if ($leafName.EndsWith('.tar.gz.enc')) {
    $baseName = $leafName.Substring(0, $leafName.Length - 11)
    $ext = '.tar.gz.enc'
  } elseif ($leafName.EndsWith('.dump.enc')) {
    $baseName = $leafName.Substring(0, $leafName.Length - 9)
    $ext = '.dump.enc'
  } elseif ($leafName.EndsWith('.rdb.enc')) {
    $baseName = $leafName.Substring(0, $leafName.Length - 8)
    $ext = '.rdb.enc'
  } elseif ($leafName.EndsWith('.tar.gz')) {
    $baseName = $leafName.Substring(0, $leafName.Length - 7)
    $ext = '.tar.gz'
  } else {
    $baseName = [System.IO.Path]::GetFileNameWithoutExtension($leafName)
    $ext = [System.IO.Path]::GetExtension($leafName)
  }

  # Copy latest artifact (+ companions) into weekly & monthly if tier tag doesn't exist yet
  $safeTag = ($ArtifactFilter -replace '[^a-zA-Z0-9_-]', '')
  $weeklyMarker = Join-Path $WeeklyDir ".tier_${weekKey}_${safeTag}.marker"
  if (-not (Test-Path $weeklyMarker) -and -not $DryRun) {
    $wTarget = Join-Path $WeeklyDir "${baseName}_weekly_${weekKey}${ext}"
    Copy-Item -Path $LatestArtifactPath -Destination $wTarget -Force
    Write-Sha256File -FilePath $wTarget | Out-Null
    Set-Content -Path $weeklyMarker -Value $now.ToString('o') -Encoding ASCII
  }

  $monthlyMarker = Join-Path $MonthlyDir ".tier_${monthKey}_${safeTag}.marker"
  if (-not (Test-Path $monthlyMarker) -and -not $DryRun) {
    $mTarget = Join-Path $MonthlyDir "${baseName}_monthly_${monthKey}${ext}"
    Copy-Item -Path $LatestArtifactPath -Destination $mTarget -Force
    Write-Sha256File -FilePath $mTarget | Out-Null
    Set-Content -Path $monthlyMarker -Value $now.ToString('o') -Encoding ASCII
  }

  # Safety: never delete the only remaining backup copy across all tiers
  $allAcrossTiers = @(
    Get-ChildItem -Path $DailyDir -Filter $ArtifactFilter -File -ErrorAction SilentlyContinue
    Get-ChildItem -Path $WeeklyDir -Filter $ArtifactFilter -File -ErrorAction SilentlyContinue
    Get-ChildItem -Path $MonthlyDir -Filter $ArtifactFilter -File -ErrorAction SilentlyContinue
  )
  $remainingTotal = $allAcrossTiers.Count

  $pruned = @()
  $tiers = @(
    @{ Dir = $DailyDir; Keep = $KeepDaily; Name = 'daily' },
    @{ Dir = $WeeklyDir; Keep = $KeepWeekly; Name = 'weekly' },
    @{ Dir = $MonthlyDir; Keep = $KeepMonthly; Name = 'monthly' }
  )

  foreach ($tier in $tiers) {
    $items = @(Get-ChildItem -Path $tier.Dir -Filter $ArtifactFilter -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)
    if ($items.Count -gt $tier.Keep) {
      $excess = $items | Select-Object -Skip $tier.Keep
      foreach ($f in $excess) {
        if ($remainingTotal -le 1) {
          Write-BackupLog -Level 'WARN' -Message "Retention safety stopped pruning '$($f.FullName)': cannot delete sole remaining backup copy."
          break
        }
        if (-not $DryRun) {
          Remove-Item -Path $f.FullName -Force
          foreach ($suf in $CompanionSuffixes) {
            $comp = "$($f.FullName)$suf"
            if (Test-Path $comp) { Remove-Item -Path $comp -Force }
          }
        }
        $remainingTotal -= 1
        $pruned += "$($tier.Name):$($f.Name)"
      }
    }
  }

  return [pscustomobject]@{
    DailyCount   = @(Get-ChildItem -Path $DailyDir -Filter $ArtifactFilter -File -ErrorAction SilentlyContinue).Count
    WeeklyCount  = @(Get-ChildItem -Path $WeeklyDir -Filter $ArtifactFilter -File -ErrorAction SilentlyContinue).Count
    MonthlyCount = @(Get-ChildItem -Path $MonthlyDir -Filter $ArtifactFilter -File -ErrorAction SilentlyContinue).Count
    Pruned       = $pruned
  }
}

function Update-BackupStatus {
  param([hashtable]$Patch)
  $p = Ensure-BackupLayout
  $state = [ordered]@{
    updatedAt = (Get-Date).ToString('o')
    postgres  = [ordered]@{}
    redis     = [ordered]@{}
  }
  if (Test-Path $p.StatusJson) {
    try {
      $existing = Get-Content -Path $p.StatusJson -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($existing) {
        if ($existing.postgres) { $state.postgres = $existing.postgres }
        if ($existing.redis) { $state.redis = $existing.redis }
        if ($existing.PSObject.Properties['encrypted']) { $state.encrypted = $existing.encrypted }
        if ($existing.PSObject.Properties['offsite']) { $state.offsite = $existing.offsite }
      }
    } catch {}
  }
  foreach ($k in $Patch.Keys) {
    $state[$k] = $Patch[$k]
  }
  $json = $state | ConvertTo-Json -Depth 6
  Set-Content -Path $p.StatusJson -Value $json -Encoding UTF8
}

Export-ModuleMember -Function Get-OmborRoot, Get-BackupPaths, Protect-BackupDirectory, Ensure-BackupLayout, Write-BackupLog, Get-DbCredentialsFromEnv, Write-Sha256File, Test-Sha256File, Invoke-GfsRetention, Update-BackupStatus
