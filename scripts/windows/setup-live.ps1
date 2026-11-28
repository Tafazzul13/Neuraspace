<#
.SYNOPSIS
  NeuraSpace LIVE Mode Windows Setup Script (Faculty Assessment Ready)
  Verifies Node.js, JDK 21, Maven, and MySQL 8.0; runs Java Orekit JUnit tests;
  initializes the 22-table MySQL schema; and creates .env for LIVE mode.
#>
param(
  [string]$MySqlHost = "127.0.0.1",
  [int]$MySqlPort = 3306,
  [string]$MySqlUser = "root",
  [string]$MySqlPassword = "",
  [string]$MySqlDatabase = "neuraspace_sda",
  [int]$JavaPort = 8081
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
Set-Location $RepoRoot

Write-Host "=== NeuraSpace LIVE Infrastructure Setup (Windows) ===" -ForegroundColor Cyan

# 1. Check required runtimes
$requiredCmds = @("node", "npm", "java", "mvn", "mysql")
foreach ($cmd in $requiredCmds) {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
    throw "Required command '$cmd' not found on PATH. Install it before running LIVE setup."
  }
}

Write-Host "[1/5] Runtime versions detected:" -ForegroundColor Green
Write-Host ("  Node.js : " + (node -v))
$javaVer = (& cmd /c "java -version 2>&1" | Select-Object -First 1)
Write-Host ("  Java    : " + $javaVer)
Write-Host ("  Maven   : " + ((mvn -v | Select-Object -First 1)))
Write-Host ("  MySQL   : " + (mysql --version))

# 2. Prompt MySQL password if not provided
if ([string]::IsNullOrEmpty($MySqlPassword)) {
  $sec = Read-Host -Prompt "Enter MySQL password for user '$MySqlUser' (leave blank if none)" -AsSecureString
  $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try {
    $MySqlPassword = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
  } finally {
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
}

# 3. Install Node.js dependencies
Write-Host "`n[2/5] Installing Node.js dependencies..." -ForegroundColor Green
npm install

# 4. Compile & Run Java 21 + Orekit JUnit 5 Tests
Write-Host "`n[3/5] Running Java 21 + Spring Boot + Orekit JUnit 5 tests..." -ForegroundColor Green
Push-Location (Join-Path $RepoRoot "java")
try {
  mvn test
} finally {
  Pop-Location
}

# 5. Provision 22-table MySQL 8.0 Schema & Seed Lookups
Write-Host "`n[4/5] Applying 22-table MySQL 8.0 schema and lookup seed..." -ForegroundColor Green
$mysqlArgs = @("-h", $MySqlHost, "-P", $MySqlPort, "-u", $MySqlUser)
if (-not [string]::IsNullOrEmpty($MySqlPassword)) {
  $env:MYSQL_PWD = $MySqlPassword
}

Get-Content (Join-Path $RepoRoot "database\mysql_schema.sql") -Raw | & mysql @mysqlArgs
Get-Content (Join-Path $RepoRoot "database\seed_demo.sql") -Raw | & mysql @mysqlArgs
$tableCount = (& mysql @mysqlArgs -N -B -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$MySqlDatabase' AND table_type='BASE TABLE';")
Write-Host "  Verified base tables in '$MySqlDatabase': $tableCount" -ForegroundColor Cyan

if ($env:MYSQL_PWD) { Remove-Item Env:\MYSQL_PWD -ErrorAction SilentlyContinue }

# 6. Write .env configured for LIVE mode
Write-Host "`n[5/5] Writing .env for LIVE mode..." -ForegroundColor Green
$bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$jwtSecret = ([System.BitConverter]::ToString($bytes) -replace '-', '').ToLower()

$envLines = @(
  'NEURASPACE_MODE="LIVE"'
  'PORT="3000"'
  "JWT_SECRET=""$jwtSecret"""
  "MYSQL_HOST=""$MySqlHost"""
  "MYSQL_PORT=""$MySqlPort"""
  "MYSQL_USER=""$MySqlUser"""
  "MYSQL_PASSWORD=""$MySqlPassword"""
  "MYSQL_DATABASE=""$MySqlDatabase"""
  "JAVA_SERVER_PORT=""$JavaPort"""
  "JAVA_COMPUTE_URL=""http://127.0.0.1:$JavaPort"""
  'CELESTRAK_BASE_URL="https://celestrak.org/NORAD/elements/gp.php"'
)
Set-Content -Path (Join-Path $RepoRoot ".env") -Value ($envLines -join "`r`n") -Encoding UTF8

Write-Host "`nSetup complete! Run .\scripts\windows\start-live.ps1 to launch Java + Node.js + React in LIVE mode." -ForegroundColor Cyan
