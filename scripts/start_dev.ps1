#requires -Version 5.1
<#
.SYNOPSIS
  Start the ScholarPulse API and Next.js web app for local demo.
.DESCRIPTION
  - verifies the Python virtualenv and node_modules (missing => install hint + exit 1)
  - starts uvicorn (API) and Next.js dev server (Web)
  - waits for both services with a bounded deadline (default 120s, env override)
  - probes /api/v1/health first, falls back to /api/health, then the Web root
  - writes process ids to .dev-server-pids.txt
  - exits non-zero when the deadline expires or dependencies are missing
.ENVIRONMENT
  SCHOLARPULSE_HEALTH_TIMEOUT_SEC   health-check deadline in seconds (default 120)
  SCHOLARPULSE_API_PORT             API port (default 8000)
  SCHOLARPULSE_WEB_PORT             Web port (default 3000)
  SCHOLARPULSE_SKIP_START=1         only run the bounded probe (no process start)
  SCHOLARPULSE_LOG_DIR              log directory (default .dev-logs)
#>
param(
    [switch]$ApiOnly,
    [string]$ApiHost = "127.0.0.1"
)
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

function Read-PortEnv {
    param([string]$Name, [int]$Default)
    $raw = [Environment]::GetEnvironmentVariable($Name)
    if ([string]::IsNullOrWhiteSpace($raw)) { return $Default }
    $parsed = 0
    if ([int]::TryParse($raw, [ref]$parsed) -and $parsed -gt 0) { return $parsed }
    return $Default
}

$TimeoutSec = Read-PortEnv "SCHOLARPULSE_HEALTH_TIMEOUT_SEC" 120
$ApiPort = Read-PortEnv "SCHOLARPULSE_API_PORT" 8000
$WebPort = Read-PortEnv "SCHOLARPULSE_WEB_PORT" 3000
$SkipStart = ([Environment]::GetEnvironmentVariable("SCHOLARPULSE_SKIP_START") -eq "1")
$LogDir = [Environment]::GetEnvironmentVariable("SCHOLARPULSE_LOG_DIR")
if ([string]::IsNullOrWhiteSpace($LogDir)) { $LogDir = Join-Path $Root ".dev-logs" }

$Python = $env:SCHOLARPULSE_PYTHON
if (-not $Python) { $Python = Join-Path $Root ".venv\Scripts\python.exe" }
if (-not (Test-Path $Python)) {
    Write-Host "Missing .venv. Create it with: py -3.13 -m venv .venv; .venv\Scripts\python.exe -m pip install -e 'apps/api[dev]'"
    exit 1
}
if (-not $ApiOnly -and -not (Test-Path (Join-Path $Root "node_modules\.bin\next.cmd")) -and
    -not (Test-Path (Join-Path $Root "apps\web\node_modules\.bin\next.cmd"))) {
    Write-Host "Missing Next.js. Install workspace dependencies with: npm ci"
    exit 1
}
if (-not (Test-Path (Join-Path $Root ".env"))) {
    Write-Warning ".env not found. Copy .env.example to .env and fill DEEPSEEK_API_KEY / DASHSCOPE_API_KEY."
}

if (-not (Test-Path $LogDir)) {
    New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
}

$Api = $null
$Web = $null
if (-not $SkipStart) {
    $mode = if ($ApiOnly) { "API" } else { "API + Web" }
    Write-Host "Starting ScholarPulse ($mode) ..."
    $Api = Start-Process -FilePath $Python `
        -ArgumentList @("-m", "uvicorn", "main:app", "--app-dir", "apps/api", "--host", "$ApiHost", "--port", "$ApiPort") `
        -WorkingDirectory $Root -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $LogDir "api.log") `
        -RedirectStandardError (Join-Path $LogDir "api.err.log")
    $pids = @($Api.Id)
    if (-not $ApiOnly) {
        $Web = Start-Process -FilePath "npm.cmd" `
            -ArgumentList @("--prefix", "apps/web", "run", "dev", "--", "--port", "$WebPort") `
            -WorkingDirectory $Root -WindowStyle Hidden -PassThru `
            -RedirectStandardOutput (Join-Path $LogDir "web.log") `
            -RedirectStandardError (Join-Path $LogDir "web.err.log")
        $pids += $Web.Id
    }
    $pids | Set-Content (Join-Path $Root ".dev-server-pids.txt")
}

$ApiReady = $false
$WebReady = $ApiOnly
$ProbeHost = if ($ApiHost -eq "0.0.0.0") { "127.0.0.1" } else { $ApiHost }
$Deadline = (Get-Date).AddSeconds($TimeoutSec)

while ((Get-Date) -lt $Deadline -and -not ($ApiReady -and $WebReady)) {
    if (-not $ApiReady) {
        try {
            $response = Invoke-WebRequest "http://${ProbeHost}:$ApiPort/api/v1/health" -UseBasicParsing -TimeoutSec 3
            $ApiReady = $response.StatusCode -eq 200
        } catch {
            try {
                $response = Invoke-WebRequest "http://${ProbeHost}:$ApiPort/api/health" -UseBasicParsing -TimeoutSec 3
                $ApiReady = $response.StatusCode -eq 200
            } catch { }
        }
    }
    if (-not $WebReady) {
        try {
            $response = Invoke-WebRequest "http://127.0.0.1:$WebPort/" -UseBasicParsing -TimeoutSec 3
            $WebReady = $response.StatusCode -eq 200
        } catch { }
    }
    if (-not ($ApiReady -and $WebReady)) { Start-Sleep -Seconds 1 }
}

if (-not ($ApiReady -and $WebReady)) {
    Write-Host "services not ready (API=$ApiReady Web=$WebReady, timeout=${TimeoutSec}s) / 服务未就绪"
    Write-Host "check ports $ApiPort / $WebPort; logs: $LogDir\api.log, $LogDir\web.log"
    if (-not $SkipStart) {
        Get-Content (Join-Path $Root ".dev-server-pids.txt") -ErrorAction SilentlyContinue |
            Where-Object { $_.Trim() } |
            ForEach-Object { taskkill /PID $_.Trim() /T /F 2>$null | Out-Null }
        Remove-Item (Join-Path $Root ".dev-server-pids.txt") -Force -ErrorAction SilentlyContinue
    }
    exit 1
}

Write-Host ""
Write-Host "API docs : http://${ProbeHost}:$ApiPort/docs   (ready=$ApiReady)"
if (-not $ApiOnly) { Write-Host "Web app  : http://127.0.0.1:$WebPort        (ready=$WebReady)" }
Write-Host "PIDs     : .dev-server-pids.txt"
Write-Host "Stop     : .\scripts\stop_dev.ps1"
Write-Host "Seed demo: .venv\Scripts\python.exe scripts\seed_demo.py"
exit 0
