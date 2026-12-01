#requires -Version 5.1
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

$pidFile = Join-Path $Root ".dev-server-pids.txt"
if (-not (Test-Path $pidFile)) {
    Write-Host "No .dev-server-pids.txt found."
    exit 0
}

Get-Content $pidFile | Where-Object { $_.Trim() } | ForEach-Object {
    Write-Host "Stopping process tree $_"
    taskkill /PID $_.Trim() /T /F 2>$null | Out-Null
}
Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
Write-Host "ScholarPulse dev processes stopped."