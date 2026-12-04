[CmdletBinding()]
param([switch]$UseEncrypted)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'BackupCommon.psm1') -Force -DisableNameChecking

$paths = Ensure-BackupLayout
$creds = Get-DbCredentialsFromEnv
$ts = (Get-Date).ToString('yyyyMMdd_HHmmss')
$pgTestContainer = "ombor-postgres-restore-test-$ts"
$redisTestContainer = "ombor-redis-restore-test-$ts"
$testDbName = 'ombor_erp_restore_test'
$stageDir = Join-Path $env:TEMP "ombor_restore_stage_$ts"
New-Item -ItemType Directory -Path $stageDir -Force | Out-Null

if ($UseEncrypted) {
  $openssl = (Get-Command openssl -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -First 1)
  if (-not $openssl) { $openssl = 'C:\Program Files\Git\usr\bin\openssl.exe' }
  $keyFile = Join-Path $env:LOCALAPPDATA 'OmborUz\keys\backup.key'
  if (-not (Test-Path $openssl) -or -not (Test-Path $keyFile)) {
    throw "OpenSSL or external backup encryption key missing for encrypted restore test."
  }
  $encPg = Get-ChildItem -Path (Join-Path $paths.BaseDir 'encrypted\postgres\daily') -Filter 'ombor_erp_*.dump.enc' -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  $encRdb = Get-ChildItem -Path (Join-Path $paths.BaseDir 'encrypted\redis\daily') -Filter 'ombor_redis_*.rdb.enc' -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  $encAof = Get-ChildItem -Path (Join-Path $paths.BaseDir 'encrypted\redis\daily') -Filter 'ombor_redis_aof_*.tar.gz.enc' -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $encPg -or -not $encRdb -or -not $encAof) { throw "Encrypted backup files missing." }

  $pgDec = Join-Path $stageDir 'decrypted.dump'
  $rdbDec = Join-Path $stageDir 'decrypted.rdb'
  $aofDec = Join-Path $stageDir 'decrypted_aof.tar.gz'
  & $openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -in $encPg.FullName -out $pgDec -pass "file:$keyFile"
  if ($LASTEXITCODE -ne 0) { throw "Failed to decrypt $($encPg.Name)" }
  & $openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -in $encRdb.FullName -out $rdbDec -pass "file:$keyFile"
  if ($LASTEXITCODE -ne 0) { throw "Failed to decrypt $($encRdb.Name)" }
  & $openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -in $encAof.FullName -out $aofDec -pass "file:$keyFile"
  if ($LASTEXITCODE -ne 0) { throw "Failed to decrypt $($encAof.Name)" }

  $latestPg = Get-Item $pgDec
  $latestRdb = Get-Item $rdbDec
  $latestAof = Get-Item $aofDec
} else {
  $latestPg = Get-ChildItem -Path $paths.PgDaily -Filter 'ombor_erp_*.dump' -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  $latestRdb = Get-ChildItem -Path $paths.RedisDaily -Filter 'ombor_redis_*.rdb' -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  $latestAof = Get-ChildItem -Path $paths.RedisDaily -Filter 'ombor_redis_aof_*.tar.gz' -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $latestPg) { throw "No PostgreSQL dump found in $($paths.PgDaily)." }
  if (-not $latestRdb -or -not $latestAof) { throw "No Redis RDB/AOF backup found in $($paths.RedisDaily)." }
}

$pgResult = $null
$redisResult = $null

try {
  Write-BackupLog -LogFile $paths.RestoreLog -Message "=== Starting ISOLATED Disaster Recovery Restore Test ==="

  # ----------------------------------------------------------------------------
  # 1. ISOLATED POSTGRESQL RESTORE TEST (ephemeral container + separate test DB)
  # ----------------------------------------------------------------------------
  Write-BackupLog -LogFile $paths.RestoreLog -Message "Launching ephemeral isolated Postgres container '$pgTestContainer'..."
  & docker run -d --name $pgTestContainer `
    -e "POSTGRES_USER=$($creds.User)" `
    -e "POSTGRES_PASSWORD=$($creds.Password)" `
    -e "POSTGRES_DB=postgres" `
    postgres:16-alpine | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Failed to launch isolated Postgres test container." }

  $ready = $false
  for ($i = 0; $i -lt 30; $i++) {
    & docker exec $pgTestContainer pg_isready -U $creds.User -d postgres 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Seconds 1
  }
  if (-not $ready) { throw "Ephemeral Postgres restore container did not become ready in time." }

  & docker exec -e "PGPASSWORD=$($creds.Password)" $pgTestContainer psql -U $creds.User -d postgres -c "CREATE DATABASE $testDbName;" | Out-Null
  & docker cp $latestPg.FullName "${pgTestContainer}:/tmp/restore.dump" | Out-Null
  & docker exec -e "PGPASSWORD=$($creds.Password)" $pgTestContainer pg_restore `
    -U $creds.User -d $testDbName --no-owner --no-acl /tmp/restore.dump 2>&1 | Out-Null
  $restoreExit = $LASTEXITCODE
  if ($restoreExit -gt 1) {
    throw "pg_restore failed critically with exit=$restoreExit."
  }

  $verifySql = @"
SELECT
  (SELECT COUNT(*) FROM pg_stat_user_tables) AS tables_count,
  (SELECT COUNT(*) FROM "Organization") AS orgs,
  (SELECT COUNT(*) FROM "User") AS users,
  (SELECT COUNT(*) FROM "Product") AS products,
  (SELECT COUNT(*) FROM "ProductionOrder") AS mos,
  (SELECT COUNT(*) FROM "JournalEntry") AS journals;
"@
  $liveCounts = (($verifySql | & docker exec -i -e "PGPASSWORD=$($creds.Password)" ombor-postgres psql -U $creds.User -d $creds.Database -t -A) -join "`n").Trim()
  $restoredCounts = (($verifySql | & docker exec -i -e "PGPASSWORD=$($creds.Password)" $pgTestContainer psql -U $creds.User -d $testDbName -t -A) -join "`n").Trim()
  if (-not $liveCounts -or $liveCounts -ne $restoredCounts) {
    throw "Restored Postgres counts mismatch! live='$liveCounts' vs restored='$restoredCounts'"
  }

  $parts = $restoredCounts.Split('|')
  $pgResult = [ordered]@{
    status         = 'PASS'
    backupFile     = $latestPg.Name
    testContainer  = $pgTestContainer
    testDatabase   = $testDbName
    tablesCount    = [int]$parts[0]
    organizations  = [int]$parts[1]
    users          = [int]$parts[2]
    products       = [int]$parts[3]
    productionOrds = [int]$parts[4]
    journalEntries = [int]$parts[5]
    parityMatch    = $true
  }
  Write-BackupLog -LogFile $paths.RestoreLog -Message "PostgreSQL isolated restore PASS: tables=$($parts[0]), orgs=$($parts[1]), users=$($parts[2]), products=$($parts[3]), mos=$($parts[4]), journals=$($parts[5]) (exact parity)."

  # ----------------------------------------------------------------------------
  # 2. ISOLATED REDIS RESTORE TEST (ephemeral container, no port conflict)
  # ----------------------------------------------------------------------------
  New-Item -ItemType Directory -Path $stageDir -Force | Out-Null
  Write-BackupLog -LogFile $paths.RestoreLog -Message "Launching ephemeral isolated Redis container '$redisTestContainer'..."

  & docker create --name $redisTestContainer redis:7-alpine redis-server --appendonly yes --appendfsync everysec | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Failed to create isolated Redis test container." }

  & docker cp $latestRdb.FullName "${redisTestContainer}:/data/dump.rdb" | Out-Null
  & docker cp $latestAof.FullName "${redisTestContainer}:/tmp/aof.tar.gz" | Out-Null
  & docker start $redisTestContainer | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Failed to start isolated Redis test container." }

  Start-Sleep -Seconds 2
  $pingTest = (& docker exec $redisTestContainer redis-cli ping).Trim()
  $dbSizeTest = (& docker exec $redisTestContainer redis-cli DBSIZE).Trim()
  $aofTest = (& docker exec $redisTestContainer redis-cli CONFIG GET appendonly appendfsync) -join ','
  $rdbCheckTest = (& docker exec $redisTestContainer redis-check-rdb /data/dump.rdb) -join ' '
  $aofExtractCheck = (& docker exec $redisTestContainer sh -c "mkdir -p /tmp/aofcheck && tar -xzf /tmp/aof.tar.gz -C /tmp/aofcheck && redis-check-aof /tmp/aofcheck/appendonlydir/appendonly.aof.manifest") -join ' '
  if ($LASTEXITCODE -ne 0 -or $pingTest -ne 'PONG') {
    throw "Isolated Redis restore validation failed (ping='$pingTest', aofCheck='$aofExtractCheck')."
  }

  $redisResult = [ordered]@{
    status        = 'PASS'
    rdbFile       = $latestRdb.Name
    aofArchive    = $latestAof.Name
    testContainer = $redisTestContainer
    ping          = $pingTest
    dbSize        = [int]$dbSizeTest
    config        = $aofTest
    rdbIntegrity  = ($rdbCheckTest -match 'Checksum OK')
    aofIntegrity  = ($aofExtractCheck -match 'is valid')
  }
  Write-BackupLog -LogFile $paths.RestoreLog -Message "Redis isolated restore PASS: ping=$pingTest, dbSize=$dbSizeTest, RDB valid=$($redisResult.rdbIntegrity), AOF valid=$($redisResult.aofIntegrity)."

  $summary = [ordered]@{
    testedAt = (Get-Date).ToString('o')
    status   = 'PASS'
    postgres = $pgResult
    redis    = $redisResult
  }
  Set-Content -Path $paths.RestoreJson -Value ($summary | ConvertTo-Json -Depth 6) -Encoding UTF8
  Write-Host ($summary | ConvertTo-Json -Depth 6)
  exit 0
} catch {
  $err = $_.Exception.Message
  Write-BackupLog -Level 'ERROR' -LogFile $paths.RestoreLog -Message "Restore test FAILED: $err"
  throw
} finally {
  # Cleanup ONLY temporary isolated test containers/folders; NEVER touch main containers or volumes!
  & docker rm -f -v $pgTestContainer 2>$null | Out-Null
  & docker rm -f -v $redisTestContainer 2>$null | Out-Null
  if (Test-Path $stageDir) { Remove-Item -Path $stageDir -Recurse -Force -ErrorAction SilentlyContinue }
}
