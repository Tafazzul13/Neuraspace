<#
.SYNOPSIS
  Launch NeuraSpace in LIVE Mode (Java 21 + Orekit on :8081, MySQL 8.0, Node.js + React on :3000)
#>
$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
Set-Location $RepoRoot

if (-not (Test-Path (Join-Path $RepoRoot ".env"))) {
  throw ".env file not found. Run .\scripts\windows\setup-live.ps1 first."
}

Write-Host "=== Launching NeuraSpace LIVE Stack ===" -ForegroundColor Cyan
$env:NEURASPACE_MODE = "LIVE"

# 1. Start Java 21 Spring Boot + Orekit microservice in a dedicated terminal window
$javaDir = Join-Path $RepoRoot "java"
Write-Host "[1/3] Starting Java 21 Spring Boot + Orekit on http://127.0.0.1:8081 ..." -ForegroundColor Green
Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$javaDir'; mvn spring-boot:run"

# 2. Wait for Java /api/java/health to report UP
Write-Host "[2/3] Waiting for Java Orekit service health check..." -ForegroundColor Yellow
$javaReady = $false
for ($i = 0; $i -lt 45; $i++) {
  try {
    $resp = Invoke-RestMethod -Uri "http://127.0.0.1:8081/api/java/health" -TimeoutSec 2
    if ($resp.status -eq "UP") {
      Write-Host "  Java UP: $($resp.runtime) | Orekit $($resp.orekitVersion) | $($resp.propagator)" -ForegroundColor Cyan
      $javaReady = $true
      break
    }
  } catch {
    Start-Sleep -Seconds 2
  }
}

if (-not $javaReady) {
  Write-Warning "Java Spring Boot did not respond on :8081 within 90s. Check the Java terminal window."
}

# 3. Start Node.js + Vite/React API & UI server in foreground
Write-Host "[3/3] Starting Node.js + React Mission Control on http://localhost:3000 ..." -ForegroundColor Green
npm run dev
