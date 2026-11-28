<#
.SYNOPSIS
  Launch NeuraSpace in standalone DEMO Mode (no external MySQL or Java service required)
#>
$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
Set-Location $RepoRoot

Write-Host "=== Launching NeuraSpace DEMO Mode (Offline / Local Store) ===" -ForegroundColor Cyan
$env:NEURASPACE_MODE = "DEMO"
npm run dev
