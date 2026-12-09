# Launches Golden Axe 3D (Three.js Browser Edition + Optional Voice LLM) on http://127.0.0.1:8080
$ErrorActionPreference = "Stop"
$webDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Write-Host "Starting Golden Axe 3D Server in $webDir ..." -ForegroundColor Yellow
Start-Process "http://127.0.0.1:8080"
Push-Location $webDir
try {
    python server.py
} finally {
    Pop-Location
}
