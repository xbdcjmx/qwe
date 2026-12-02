#requires -Version 5.1
<#
.SYNOPSIS
    ScholarPulse (智脉笔记) 一键云端更新部署 & 云端版 Android APK 打包脚本。

.DESCRIPTION
    本脚本不包含任何明文密码或密钥。
    支持按改动范围精准更新，避免重复耗时操作：
      - 首次免密配对（可选）：.\scripts\deploy_cloud.ps1 -SetupSshKey
      - 仅更新后端（~10秒）： .\scripts\deploy_cloud.ps1 -BackendOnly
      - 仅更新网页前端：      .\scripts\deploy_cloud.ps1 -WebOnly
      - 更新后端 + 网页：     .\scripts\deploy_cloud.ps1
      - 全量更新 + 重打 APK： .\scripts\deploy_cloud.ps1 -WithApk
      - 仅重打云端 APK：      .\scripts\deploy_cloud.ps1 -ApkOnly

.PARAMETER ServerHost
    云服务器公网 IP 或域名，默认 47.102.215.236。
.PARAMETER Port
    公网统一入口端口，默认 8080。
.PARAMETER Scheme
    访问协议（http 或 https），默认 http。
.PARAMETER User
    SSH 登录用户名，默认 root。
.PARAMETER KeyPath
    可选 SSH 私钥路径；留空则自动尝试 ~/.ssh/id_ed25519 或交互式密码登录。
.PARAMETER BackendOnly
    只上传后端源码并重启 scholarpulse-api。
.PARAMETER WebOnly
    只构建静态前端并上传到云端 Nginx 目录。
.PARAMETER ApkOnly
    只构建静态前端并打包云端版 Android APK（不连接服务器）。
.PARAMETER WithApk
    在更新云端的同时，同步构建并打包直连公网的 Android APK。
.PARAMETER InstallDeps
    更新后端时同步通过阿里云 PyPI 镜像刷新 Python 依赖（修改 pyproject.toml 时开启）。
.PARAMETER SyncModels
    重新上传 data/models/sherpa 本地语音与声纹模型（266MB，平时无需开启）。
.PARAMETER SetupSshKey
    一键配置本机 SSH 公钥免密登录（配置一次后，后续发布无需输入服务器密码）。
.PARAMETER Variant
    Android APK 构建类型：debug（默认）或 release。
#>
param(
    [string]$ServerHost = "47.102.215.236",
    [int]$Port = 8080,
    [ValidateSet("http", "https")]
    [string]$Scheme = "http",
    [string]$User = "root",
    [string]$KeyPath = "",
    [switch]$BackendOnly,
    [switch]$WebOnly,
    [switch]$ApkOnly,
    [switch]$WithApk,
    [switch]$InstallDeps,
    [switch]$SyncModels,
    [switch]$SetupSshKey,
    [ValidateSet("debug", "release")]
    [string]$Variant = "debug",
    [string]$OtaVersion = "",
    [string]$OtaNotes = "功能体验优化与已知问题修复",
    [switch]$OtaMandatory,
    [int]$MinNativeVersionCode = 1
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

$DefaultPort = if ($Scheme -eq "https") { 443 } else { 80 }
$BaseUrl = if ($Port -eq $DefaultPort) { "${Scheme}://${ServerHost}" } else { "${Scheme}://${ServerHost}:${Port}" }
$WsScheme = if ($Scheme -eq "https") { "wss" } else { "ws" }
$WsUrl = if ($Port -eq $DefaultPort) { "${WsScheme}://${ServerHost}" } else { "${WsScheme}://${ServerHost}:${Port}" }

function Write-Banner([string]$Text) {
    Write-Host ""
    Write-Host "========================================" -ForegroundColor Cyan
    Write-Host "  $Text" -ForegroundColor Cyan
    Write-Host "========================================" -ForegroundColor Cyan
}

function Resolve-SshKey {
    if (-not [string]::IsNullOrWhiteSpace($KeyPath)) {
        if (-not (Test-Path -LiteralPath $KeyPath)) {
            throw "指定的 SSH 私钥不存在：$KeyPath"
        }
        return $KeyPath
    }
    $defaultKey = Join-Path $HOME ".ssh\id_ed25519"
    if (Test-Path -LiteralPath $defaultKey) {
        return $defaultKey
    }
    return ""
}

function Get-SshCommonArgs([string]$ResolvedKey) {
    $args = @("-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=20")
    if (-not [string]::IsNullOrWhiteSpace($ResolvedKey)) {
        $args += @("-i", $ResolvedKey)
    }
    return $args
}

function Invoke-RemoteBash([string]$ScriptBody, [string]$ResolvedKey) {
    $clean = $ScriptBody -replace "`r", ""
    $sshArgs = Get-SshCommonArgs $ResolvedKey
    $clean | & ssh @sshArgs "${User}@${ServerHost}" "bash -s"
    if ($LASTEXITCODE -ne 0) {
        throw "远端命令执行失败（exit $LASTEXITCODE）。"
    }
}

function Copy-ToRemote([string]$LocalFile, [string]$RemotePath, [string]$ResolvedKey) {
    $sshArgs = Get-SshCommonArgs $ResolvedKey
    & scp @sshArgs $LocalFile "${User}@${ServerHost}:${RemotePath}"
    if ($LASTEXITCODE -ne 0) {
        throw "文件上传失败：$LocalFile -> $RemotePath（exit $LASTEXITCODE）。"
    }
}

function Resolve-AndroidToolchain {
    $candidates = @(
        (Join-Path $Root ".toolchain"),
        "D:\30328\软件创新大赛\ScholarPulse_Mobile_App\.toolchain"
    )
    $jdk = $env:JAVA_HOME
    $sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { $env:ANDROID_SDK_ROOT }
    $gradleZip = ""

    foreach ($dir in $candidates) {
        if ([string]::IsNullOrWhiteSpace($jdk) -and (Test-Path (Join-Path $dir "jdk21"))) {
            $jdk = Join-Path $dir "jdk21"
        }
        if ([string]::IsNullOrWhiteSpace($sdk) -and (Test-Path (Join-Path $dir "android-sdk"))) {
            $sdk = Join-Path $dir "android-sdk"
        }
        if ([string]::IsNullOrWhiteSpace($gradleZip) -and (Test-Path (Join-Path $dir "gradle-8.11.1-all.zip"))) {
            $gradleZip = Join-Path $dir "gradle-8.11.1-all.zip"
        }
    }

    if ([string]::IsNullOrWhiteSpace($jdk) -or -not (Test-Path $jdk)) {
        throw "未找到 JDK 21，请设置 JAVA_HOME 或将 jdk21 放入 .toolchain 目录。"
    }
    if ([string]::IsNullOrWhiteSpace($sdk) -or -not (Test-Path $sdk)) {
        throw "未找到 Android SDK，请设置 ANDROID_HOME 或将 android-sdk 放入 .toolchain 目录。"
    }
    return @{
        Jdk = $jdk
        Sdk = $sdk
        GradleZip = $gradleZip
    }
}

# 0. 可选：一次性配置免密 SSH 公钥
if ($SetupSshKey) {
    Write-Banner "配置免密 SSH 登录 (${User}@${ServerHost})"
    $sshDir = Join-Path $HOME ".ssh"
    New-Item -ItemType Directory -Force -Path $sshDir | Out-Null
    $privKey = Join-Path $sshDir "id_ed25519"
    $pubKey = "$privKey.pub"
    if (-not (Test-Path -LiteralPath $privKey)) {
        & ssh-keygen -t ed25519 -N '""' -f $privKey
        if ($LASTEXITCODE -ne 0) { throw "生成 SSH 密钥失败。" }
    }
    $pubContent = (Get-Content -LiteralPath $pubKey -Raw).Trim()
    Write-Host "接下来请输入一次服务器 ${User} 密码，写入公钥后今后即可免密一键发布：" -ForegroundColor Yellow
    $setupScript = @"
set -e
mkdir -p ~/.ssh && chmod 700 ~/.ssh
grep -qxF '$pubContent' ~/.ssh/authorized_keys 2>/dev/null || echo '$pubContent' >> ~/.ssh/authorized_keys
chmod 600 ~/.ssh/authorized_keys
echo "SSH_KEY_SETUP_OK"
"@
    Invoke-RemoteBash $setupScript ""
    Write-Host "免密登录已配置完成！后续可直接运行 .\scripts\deploy_cloud.ps1" -ForegroundColor Green
    exit 0
}

# 计算本次需要执行的步骤
$DoBackend = $false
$DoWebUpload = $false
$DoStaticBuild = $false
$DoApk = $false

if ($ApkOnly) {
    $DoStaticBuild = $true
    $DoApk = $true
} elseif ($BackendOnly) {
    $DoBackend = $true
} elseif ($WebOnly) {
    $DoStaticBuild = $true
    $DoWebUpload = $true
    if ($WithApk) { $DoApk = $true }
} else {
    $DoBackend = $true
    $DoStaticBuild = $true
    $DoWebUpload = $true
    if ($WithApk) { $DoApk = $true }
}

$ResolvedKey = Resolve-SshKey
$TmpDir = Join-Path $env:TEMP ("scholarpulse-deploy-" + (Get-Date -Format "yyyyMMdd-HHmmss"))
New-Item -ItemType Directory -Force -Path $TmpDir | Out-Null

Write-Host "目标公网地址: $BaseUrl" -ForegroundColor Green
Write-Host "执行计划: Backend=$DoBackend | WebUpload=$DoWebUpload | StaticBuild=$DoStaticBuild | Apk=$DoApk ($Variant)" -ForegroundColor Gray

try {
    # 1. 更新后端
    if ($DoBackend) {
        Write-Banner "1. 打包并上传后端源码 (apps/api)"
        $apiTar = Join-Path $TmpDir "api_src.tar.gz"
        & tar -czf $apiTar --exclude="__pycache__" --exclude=".pytest_cache" --exclude="*.egg-info" -C apps/api .
        if ($LASTEXITCODE -ne 0) { throw "打包后端失败。" }
        Copy-ToRemote $apiTar "/tmp/api_src.tar.gz" $ResolvedKey

        $installBlock = if ($InstallDeps) {
            @"
export UV_INDEX_URL=https://mirrors.aliyun.com/pypi/simple/
export UV_DEFAULT_INDEX=https://mirrors.aliyun.com/pypi/simple/
uv pip install --python /opt/scholarpulse/.venv/bin/python -i https://mirrors.aliyun.com/pypi/simple/ -e /opt/scholarpulse/apps/api
"@
        } else {
            "# 跳过依赖重装（如需更新依赖请加 -InstallDeps）"
        }

        $remoteApiScript = @"
set -e
rm -rf /opt/scholarpulse/apps/api/*
tar -xzf /tmp/api_src.tar.gz -C /opt/scholarpulse/apps/api
rm -f /tmp/api_src.tar.gz
/opt/scholarpulse/.venv/bin/python -m py_compile /opt/scholarpulse/apps/api/*.py
$installBlock
systemctl restart scholarpulse-api
for i in `$(seq 1 30); do
  if curl -sf http://127.0.0.1:8000/api/v1/health >/dev/null 2>&1; then
    echo "BACKEND_RESTART_OK"
    exit 0
  fi
  sleep 1
done
echo "BACKEND_START_FAILED"
journalctl -u scholarpulse-api -n 50 --no-pager
exit 1
"@
        Invoke-RemoteBash $remoteApiScript $ResolvedKey
    }

    # 可选：同步 Sherpa 语音/声纹模型
    if ($SyncModels) {
        Write-Banner "同步 Sherpa 本地语音与声纹模型 (data/models/sherpa)"
        if (-not (Test-Path "data\models\sherpa")) {
            throw "本地未找到 data\models\sherpa 目录。"
        }
        $modelTar = Join-Path $TmpDir "sherpa_models.tar"
        & tar -cf $modelTar -C data/models sherpa
        if ($LASTEXITCODE -ne 0) { throw "打包模型失败。" }
        Copy-ToRemote $modelTar "/tmp/sherpa_models.tar" $ResolvedKey
        $modelScript = @"
set -e
mkdir -p /opt/scholarpulse/data/models
rm -rf /opt/scholarpulse/data/models/sherpa
tar -xf /tmp/sherpa_models.tar -C /opt/scholarpulse/data/models/
rm -f /tmp/sherpa_models.tar
systemctl restart scholarpulse-api
echo "MODELS_SYNCED_OK"
"@
        Invoke-RemoteBash $modelScript $ResolvedKey
    }

    # 2. 构建公网静态前端包
    if ($DoStaticBuild) {
        $BuildAppVersion = if (-not [string]::IsNullOrWhiteSpace($OtaVersion)) { $OtaVersion.Trim() } else { "1.0.0" }
        Write-Banner "2. 构建公网版静态前端 ($BaseUrl, v$BuildAppVersion)"
        $env:CAPACITOR_BUILD = "1"
        $env:NEXT_PUBLIC_STATIC_EXPORT = "1"
        $env:NEXT_PUBLIC_APP_WEB_VERSION = $BuildAppVersion
        $env:NEXT_PUBLIC_API_BASE_URL = $BaseUrl
        $env:NEXT_PUBLIC_WS_BASE = $WsUrl
        $env:NEXT_PUBLIC_WEB_BASE_URL = $BaseUrl
        try {
            & npm --prefix apps/web run build
            if ($LASTEXITCODE -ne 0) { throw "前端静态导出构建失败（exit $LASTEXITCODE）。" }
        } finally {
            Remove-Item Env:CAPACITOR_BUILD -ErrorAction SilentlyContinue
            Remove-Item Env:NEXT_PUBLIC_STATIC_EXPORT -ErrorAction SilentlyContinue
            Remove-Item Env:NEXT_PUBLIC_APP_WEB_VERSION -ErrorAction SilentlyContinue
            Remove-Item Env:NEXT_PUBLIC_API_BASE_URL -ErrorAction SilentlyContinue
            Remove-Item Env:NEXT_PUBLIC_WS_BASE -ErrorAction SilentlyContinue
            Remove-Item Env:NEXT_PUBLIC_WEB_BASE_URL -ErrorAction SilentlyContinue
        }
    }

    # 2.5 可选：构建并推送移动端 OTA 热更新包（联网 APK 用户启动自动弹窗升级）
    if (-not [string]::IsNullOrWhiteSpace($OtaVersion)) {
        $CleanOtaVer = $OtaVersion.Trim()
        if (-not ($CleanOtaVer -match '^[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9]+)?$')) {
            throw "OTA 版本号格式不合法：$CleanOtaVer（示例：1.0.1）"
        }
        Write-Banner "2.5 打包并推送安卓 OTA 热更新包 (v$CleanOtaVer)"
        $otaDir = Join-Path $Root "data\ota"
        New-Item -ItemType Directory -Force -Path $otaDir | Out-Null
        $zipName = "zhimai-web-$CleanOtaVer.zip"
        $zipPath = Join-Path $otaDir $zipName
        if (Test-Path $zipPath) { Remove-Item -Force $zipPath }

        # 严禁使用 PowerShell 5.1 Compress-Archive（会写入反斜杠 \ 导致 Android/Linux 解压后 CSS/JS 404）
        Add-Type -AssemblyName System.IO.Compression
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $outRootFull = (Resolve-Path (Join-Path $Root "apps\web\out")).Path.TrimEnd("\", "/")
        $zipArchive = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)
        $posixCount = 0
        $hasNextStatic = $false
        try {
            $allFiles = Get-ChildItem -Path $outRootFull -Recurse -File
            foreach ($f in $allFiles) {
                $relPath = $f.FullName.Substring($outRootFull.Length + 1).Replace("\", "/")
                if ($relPath.Contains("\")) { throw "OTA ZIP 路径含非法反斜杠：$relPath" }
                if ($relPath.StartsWith("_next/static/")) { $hasNextStatic = $true }
                [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                    $zipArchive,
                    $f.FullName,
                    $relPath,
                    [System.IO.Compression.CompressionLevel]::Optimal
                ) | Out-Null
                $posixCount += 1
            }
        } finally {
            $zipArchive.Dispose()
        }
        if (-not $hasNextStatic -or $posixCount -lt 5) {
            throw "OTA ZIP 校验失败：缺少 _next/static/ 静态资源目录（entries=$posixCount）。"
        }
        Write-Host "OTA ZIP 已使用 POSIX 正斜杠打包完成（共 $posixCount 个文件，0 反斜杠）" -ForegroundColor Green
        $otaSha = (Get-FileHash -Path $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
        $otaSize = (Get-Item $zipPath).Length
        $otaPublishedAt = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
        $manifestObj = [ordered]@{
            version              = $CleanOtaVer
            minNativeVersionCode = $MinNativeVersionCode
            releaseNotes         = $OtaNotes
            mandatory            = [bool]$OtaMandatory
            fileName             = $zipName
            sha256               = $otaSha
            sizeBytes            = $otaSize
            publishedAt          = $otaPublishedAt
        }
        $manifestPath = Join-Path $otaDir "latest.json"
        [System.IO.File]::WriteAllText($manifestPath, ($manifestObj | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding($false)))

        if (-not $ApkOnly) {
            Copy-ToRemote $zipPath "/tmp/$zipName" $ResolvedKey
            Copy-ToRemote $manifestPath "/tmp/ota_latest.json" $ResolvedKey
            $otaScript = @"
set -e
mkdir -p /opt/scholarpulse/data/ota
mv -f "/tmp/$zipName" "/opt/scholarpulse/data/ota/$zipName"
mv -f /tmp/ota_latest.json /opt/scholarpulse/data/ota/latest.json
chmod 644 "/opt/scholarpulse/data/ota/$zipName" /opt/scholarpulse/data/ota/latest.json
echo "OTA_PUBLISHED_OK v$CleanOtaVer"
"@
            Invoke-RemoteBash $otaScript $ResolvedKey
            $otaCheck = Invoke-RestMethod -Uri "$BaseUrl/api/v1/app/update/check?currentVersion=1.0.0&platform=android&nativeVersionCode=1" -TimeoutSec 15
            Write-Host "OTA Check ($BaseUrl): hasUpdate=$($otaCheck.hasUpdate) latest=$($otaCheck.latestVersion) url=$($otaCheck.bundleUrl)" -ForegroundColor Green
        }
    }

    # 3. 上传静态前端到云端 Nginx
    if ($DoWebUpload) {
        Write-Banner "3. 上传并刷新云端网页前端"
        $webTar = Join-Path $TmpDir "web_out.tar.gz"
        & tar -czf $webTar -C apps/web/out .
        if ($LASTEXITCODE -ne 0) { throw "打包前端失败。" }
        Copy-ToRemote $webTar "/tmp/web_out.tar.gz" $ResolvedKey
        $webScript = @"
set -e
rm -rf /opt/scholarpulse/web/*
tar -xzf /tmp/web_out.tar.gz -C /opt/scholarpulse/web
rm -f /tmp/web_out.tar.gz
nginx -t && systemctl reload nginx
echo "WEB_DEPLOYED_OK"
"@
        Invoke-RemoteBash $webScript $ResolvedKey
    }

    # 4. 云端公网健康检查
    if ($DoBackend -or $DoWebUpload) {
        Write-Banner "4. 校验公网服务连通性"
        $healthResp = Invoke-WebRequest -Uri "$BaseUrl/api/v1/health" -TimeoutSec 15 -UseBasicParsing
        Write-Host "API Health ($BaseUrl/api/v1/health): HTTP $($healthResp.StatusCode)" -ForegroundColor Green
        $webResp = Invoke-WebRequest -Uri "$BaseUrl/" -TimeoutSec 15 -UseBasicParsing
        Write-Host "Web Home   ($BaseUrl/): HTTP $($webResp.StatusCode)" -ForegroundColor Green
    }

    # 5. 重打直连云端的 Android APK
    if ($DoApk) {
        Write-Banner "5. 同步并编译云端版 Android APK ($Variant)"
        $tc = Resolve-AndroidToolchain
        & npm --prefix apps/web run cap:sync
        if ($LASTEXITCODE -ne 0) { throw "cap sync android 失败。" }

        $apkChunkDir = Join-Path $Root "apps\web\android\app\src\main\assets\public\_next\static\chunks"
        $bakedHit = Get-ChildItem -Path $apkChunkDir -Recurse -Filter "*.js" -ErrorAction SilentlyContinue |
            Select-String -SimpleMatch $BaseUrl -List |
            Select-Object -First 1
        if (-not $bakedHit) {
            throw "校验失败：Android 静态资源中未检测到云端后端地址 $BaseUrl，已中止打 APK 以免产出空地址安装包。"
        }
        Write-Host "已确认 Android 内置资源已写入云端地址: $BaseUrl" -ForegroundColor Green

        $env:JAVA_HOME = $tc.Jdk
        $env:ANDROID_HOME = $tc.Sdk
        $env:ANDROID_SDK_ROOT = $tc.Sdk
        $env:PATH = "$($tc.Jdk)\bin;$($tc.Sdk)\platform-tools;$env:PATH"

        $wrapperProps = Join-Path $Root "apps\web\android\gradle\wrapper\gradle-wrapper.properties"
        $wrapperOriginal = Get-Content -LiteralPath $wrapperProps -Raw
        $patched = $false
        if (-not [string]::IsNullOrWhiteSpace($tc.GradleZip) -and (Test-Path -LiteralPath $tc.GradleZip)) {
            $gradleUri = (New-Object System.Uri($tc.GradleZip)).AbsoluteUri
            $patchedContent = $wrapperOriginal -replace "distributionUrl=.*", ("distributionUrl=" + $gradleUri)
            Set-Content -LiteralPath $wrapperProps -Value $patchedContent -NoNewline -Encoding ASCII
            $patched = $true
        }

        Push-Location (Join-Path $Root "apps\web\android")
        try {
            $gradleTask = if ($Variant -eq "release") { "assembleRelease" } else { "assembleDebug" }
            & .\gradlew.bat $gradleTask --no-daemon
            if ($LASTEXITCODE -ne 0) { throw "Gradle 编译 APK 失败（exit $LASTEXITCODE）。" }
        } finally {
            Pop-Location
            if ($patched) {
                Set-Content -LiteralPath $wrapperProps -Value $wrapperOriginal -NoNewline -Encoding ASCII
            }
        }

        $apkCandidates = if ($Variant -eq "release") {
            @(
                "apps\web\android\app\build\outputs\apk\release\app-release.apk",
                "apps\web\android\app\build\outputs\apk\release\app-release-unsigned.apk"
            )
        } else {
            @("apps\web\android\app\build\outputs\apk\debug\app-debug.apk")
        }
        $apkFile = $apkCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
        if (-not $apkFile) { throw "未找到生成的 APK 文件。" }
        $releaseArtifactDir = Join-Path $Root "artifacts"
        New-Item -ItemType Directory -Force -Path $releaseArtifactDir | Out-Null
        $publishedApk = Join-Path $releaseArtifactDir "智脉笔记.apk"
        Copy-Item -LiteralPath $apkFile -Destination $publishedApk -Force
        $item = Get-Item $publishedApk
        $sha = (Get-FileHash $publishedApk -Algorithm SHA256).Hash
        Write-Host ""
        Write-Host "APK 编译并同步至 artifacts 完成：" -ForegroundColor Green
        Write-Host "  文件: $($item.FullName)"
        Write-Host "  大小: $([math]::Round($item.Length / 1MB, 2)) MB"
        Write-Host "  SHA256: $sha"
    }

    Write-Host ""
    Write-Host "全部执行完成！" -ForegroundColor Green
} finally {
    Remove-Item -Path $TmpDir -Recurse -Force -ErrorAction SilentlyContinue
}
