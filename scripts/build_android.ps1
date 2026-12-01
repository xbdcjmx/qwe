#requires -Version 5.1
<#
  One-command Android delivery gate:
  toolchain check -> static export -> cap sync -> asset/plugin verification
  -> Gradle debug APK -> SHA-256 -> optional adb install.
#>
param(
    [string]$ApiBase = "",
    [string]$WsBase = "",
    [ValidateSet("debug", "release")]
    [string]$Variant = "debug",
    [switch]$SkipStatic,
    [switch]$SkipGradle,
    [string]$DeviceSerial = ""
)
$ErrorActionPreference = "Continue"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

function Resolve-Toolchain {
    param([string]$EnvName, [string[]]$Candidates, [string]$Label)
    $fromEnv = [Environment]::GetEnvironmentVariable($EnvName)
    if (-not [string]::IsNullOrWhiteSpace($fromEnv) -and (Test-Path $fromEnv)) {
        return $fromEnv
    }
    foreach ($candidate in $Candidates) {
        if (Test-Path $candidate) { return $candidate }
    }
    throw "Missing $Label. Set $EnvName or place it under .toolchain."
}

$Jdk = Resolve-Toolchain "JAVA_HOME" @(
    (Join-Path $Root ".toolchain\jdk21")
) "JDK 21"
$Sdk = Resolve-Toolchain "ANDROID_HOME" @(
    (Join-Path $Root ".toolchain\android-sdk"),
    [Environment]::GetEnvironmentVariable("ANDROID_SDK_ROOT")
) "Android SDK"

Remove-Item Env:JAVA_TOOL_OPTIONS -ErrorAction SilentlyContinue
$env:JAVA_HOME = $Jdk
$env:ANDROID_HOME = $Sdk
$env:ANDROID_SDK_ROOT = $Sdk
$env:PATH = "$Jdk\bin;$Sdk\platform-tools;$env:PATH"

$Adb = Join-Path $Sdk "platform-tools\adb.exe"
$aapt = Join-Path $Sdk "build-tools\35.0.0\aapt.exe"
$WebRoot = Join-Path $Root "apps\web"
$AndroidRoot = Join-Path $WebRoot "android"
$OutDir = Join-Path $WebRoot "out"
$AssetsPublic = Join-Path $AndroidRoot "app\src\main\assets\public"
$Stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$ArtifactDir = Join-Path $Root "artifacts\android-$Stamp"
New-Item -ItemType Directory -Force -Path $ArtifactDir | Out-Null
$Log = Join-Path $ArtifactDir "build-android.log"

function Write-Step([string]$Message) {
    $line = "== $Message =="
    Write-Host $line
    $line | Tee-Object -FilePath $Log -Append | Out-Null
}

Write-Step "toolchain"
& (Join-Path $Jdk "bin\java.exe") -version 2>&1 | Tee-Object -FilePath $Log -Append | Out-Host
Write-Host "JDK: $Jdk"
Write-Host "SDK: $Sdk"

if ([string]::IsNullOrWhiteSpace($ApiBase)) {
    $ApiBase = $env:NEXT_PUBLIC_API_BASE_URL
}
if ([string]::IsNullOrWhiteSpace($ApiBase)) {
    $ip = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" } |
        Select-Object -First 1).IPAddress
    if ([string]::IsNullOrWhiteSpace($ip)) { $ip = "127.0.0.1" }
    $ApiBase = "http://${ip}:8000"
}
if ([string]::IsNullOrWhiteSpace($WsBase)) {
    $WsBase = $ApiBase -replace "^http", "ws"
}

if (-not $SkipStatic) {
    Write-Step "static export"
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root "scripts\build_static.ps1") `
        -ApiBase $ApiBase -WsBase $WsBase 2>&1 |
        Tee-Object -FilePath $Log -Append | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "static export failed (exit $LASTEXITCODE)" }
}
if (-not (Test-Path (Join-Path $OutDir "index.html"))) { throw "missing out/index.html" }
foreach ($page in @("timetable.html", "agent.html", "settings\models.html")) {
    if (-not (Test-Path -LiteralPath (Join-Path $OutDir $page))) {
        throw "missing exported mobile page: $page"
    }
}

Write-Step "capacitor sync"
npm --prefix apps/web run cap:sync 2>&1 | Tee-Object -FilePath $Log -Append | Out-Host
if ($LASTEXITCODE -ne 0) { throw "cap sync failed (exit $LASTEXITCODE)" }

Write-Step "verify synced assets"
if (-not (Test-Path (Join-Path $AssetsPublic "index.html"))) {
    throw "missing Android assets index.html after cap sync"
}
$OutFiles = Get-ChildItem -Path $OutDir -Recurse -File
$Mismatch = @()
foreach ($file in $OutFiles) {
    $relative = $file.FullName.Substring($OutDir.Length + 1)
    $target = Join-Path $AssetsPublic $relative
    if (-not (Test-Path -LiteralPath $target)) { $Mismatch += "missing:$relative"; continue }
    $sourceHash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
    $targetHash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash
    if ($sourceHash -ne $targetHash) { $Mismatch += "hash:$relative" }
}
if ($Mismatch.Count -gt 0) {
    $Mismatch | Select-Object -First 20 | Tee-Object -FilePath $Log -Append | Out-Host
    throw "Android assets do not match out/ ($($Mismatch.Count) files)"
}
Get-ChildItem -Path $AssetsPublic -Recurse -File |
    ForEach-Object {
        $relative = $_.FullName.Substring($AssetsPublic.Length + 1).Replace("\", "/")
        $hash = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash
        "$hash  $relative"
    } | Sort-Object | Set-Content (Join-Path $ArtifactDir "ANDROID_ASSETS_SHA256.txt") -Encoding ASCII

Write-Step "verify native plugins"
$PluginFile = Join-Path $AndroidRoot "app\src\main\assets\capacitor.plugins.json"
if (-not (Test-Path $PluginFile)) { throw "missing capacitor.plugins.json" }
$PluginText = Get-Content -LiteralPath $PluginFile -Raw
$Required = @("Camera", "Network", "Haptics", "App", "Keyboard", "Filesystem", "Share")
$Missing = @()
foreach ($plugin in $Required) {
    if ($PluginText -notmatch $plugin) { $Missing += $plugin }
}
if ($Missing.Count -gt 0) { throw "native plugins missing from generated manifest: $($Missing -join ', ')" }
$PluginText | Set-Content (Join-Path $ArtifactDir "capacitor.plugins.json") -Encoding UTF8

$NativeConfig = Join-Path $AndroidRoot "app\src\main\assets\capacitor.config.json"
if (Test-Path $NativeConfig) {
    $configText = Get-Content -LiteralPath $NativeConfig -Raw
    if ($configText -match "CAPACITOR_SERVER_URL" -or $configText -match '"url"\s*:\s*"http://127\.0\.0\.1') {
        throw "Android config still points to a development server URL"
    }
    Copy-Item -LiteralPath $NativeConfig -Destination (Join-Path $ArtifactDir "capacitor.config.json") -Force
}

$GradlePlugins = Join-Path $AndroidRoot "app\capacitor.build.gradle"
$GradleSettings = Join-Path $AndroidRoot "capacitor.settings.gradle"
$GradleText = (Get-Content -LiteralPath $GradlePlugins -Raw) + (Get-Content -LiteralPath $GradleSettings -Raw)
foreach ($module in @("camera", "network", "haptics", "app", "keyboard", "filesystem", "share")) {
    if ($GradleText -notmatch "capacitor-$module") { throw "Gradle missing capacitor-$module" }
}

if (-not $SkipGradle) {
    Write-Step "gradle $Variant"
    $WrapperProps = Join-Path $AndroidRoot "gradle\wrapper\gradle-wrapper.properties"
    $WrapperOriginal = Get-Content -LiteralPath $WrapperProps -Raw
    $LocalGradle = Join-Path $Root ".toolchain\gradle-8.11.1-all.zip"
    $UseLocalGradle = Test-Path -LiteralPath $LocalGradle
    if ($UseLocalGradle) {
        $GradleUri = (New-Object System.Uri($LocalGradle)).AbsoluteUri
        $PatchedWrapper = $WrapperOriginal -replace "distributionUrl=.*", ("distributionUrl=" + $GradleUri)
        Set-Content -LiteralPath $WrapperProps -Value $PatchedWrapper -NoNewline -Encoding ASCII
        Write-Host "Using local Gradle distribution: $LocalGradle"
    }
    Push-Location $AndroidRoot
    try {
        if ($Variant -eq "release") {
            .\gradlew.bat assembleRelease --no-daemon 2>&1 | Tee-Object -FilePath $Log -Append | Out-Host
        }
        else {
            .\gradlew.bat assembleDebug --no-daemon 2>&1 | Tee-Object -FilePath $Log -Append | Out-Host
        }
        if ($LASTEXITCODE -ne 0) { throw "Gradle failed (exit $LASTEXITCODE)" }
    }
    finally {
        Pop-Location
        if ($UseLocalGradle) {
            Set-Content -LiteralPath $WrapperProps -Value $WrapperOriginal -NoNewline -Encoding ASCII
        }
    }
}

$ApkSource = if ($Variant -eq "release") {
    Join-Path $AndroidRoot "app\build\outputs\apk\release\app-release-unsigned.apk"
} else {
    Join-Path $AndroidRoot "app\build\outputs\apk\debug\app-debug.apk"
}
$ApkTarget = Join-Path $ArtifactDir ("智脉笔记-{0}-{1}.apk" -f $Variant, $Stamp)
if (-not (Test-Path $ApkSource)) {
    if ($SkipGradle) {
        Write-Host "Gradle skipped; no APK produced in this run."
    } else {
        throw "APK not produced: $ApkSource"
    }
}
else {
    Copy-Item -LiteralPath $ApkSource -Destination $ApkTarget -Force
    $Hash = (Get-FileHash -LiteralPath $ApkTarget -Algorithm SHA256).Hash
    $Size = (Get-Item $ApkTarget).Length
    Write-Host "APK: $ApkTarget"
    Write-Host "SHA-256: $Hash"
    Write-Host "Size: $Size bytes"

    if (Test-Path $aapt) {
        $AaptCopy = Join-Path $env:TEMP ("scholarpulse-{0}.apk" -f $Stamp)
        Copy-Item -LiteralPath $ApkTarget -Destination $AaptCopy -Force
        try {
            & $aapt dump badging $AaptCopy 2>&1 |
                Tee-Object -FilePath (Join-Path $ArtifactDir "aapt-badging.txt") | Out-Host
        }
        finally {
            Remove-Item -LiteralPath $AaptCopy -Force -ErrorAction SilentlyContinue
        }
    }

    if (-not [string]::IsNullOrWhiteSpace($DeviceSerial)) {
        Write-Step "adb install"
        & $Adb -s $DeviceSerial install -r $ApkTarget 2>&1 | Tee-Object -FilePath $Log -Append | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "adb install failed (exit $LASTEXITCODE)" }
        & $Adb -s $DeviceSerial shell am start -n "com.scholarpulse.app/.MainActivity" 2>&1 |
            Tee-Object -FilePath $Log -Append | Out-Host
    }
    else {
        Write-Host "No -DeviceSerial provided; install step skipped."
    }

    @(
        "ScholarPulse Android APK",
        "stamp=$Stamp",
        "variant=$Variant",
        "apiBase=$ApiBase",
        "wsBase=$WsBase",
        "apk=$ApkTarget",
        "size=$Size",
        "sha256=$Hash",
        "device=$DeviceSerial",
        "plugins=$($Required -join ',')"
    ) | Set-Content (Join-Path $ArtifactDir "BUILD_INFO.txt") -Encoding UTF8
}

Write-Host "artifact dir: $ArtifactDir"
exit 0
