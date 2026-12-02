<#
.SYNOPSIS
    智脉笔记（Android）一键构建阿里云热更新包（Windows）。
.DESCRIPTION
    编译静态前端并打包为 data/ota/zhimai-web-<Version>.zip，同时自动计算 SHA-256 并生成 data/ota/latest.json。
    随后只需将 data/ota/ 目录同步至阿里云服务器的项目 data/ota/ 目录，用户下次打开智脉笔记即可自动弹窗提示更新并自动重启，无需重发 APK。
.EXAMPLE
    .\scripts\build_ota_bundle.ps1 -Version "1.0.1" -Notes "修复截图导课体验与优化首页加载速度"
#>
param(
    [Parameter(Mandatory = $true)]
    [string]$Version,

    [string]$Notes = "功能体验优化与已知问题修复",

    [switch]$Mandatory,

    [int]$MinNativeVersionCode = 1,

    [string]$ApiBase = "http://47.102.215.236:8080"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$WebDir = Join-Path $RepoRoot "apps\web"
$OutDir = Join-Path $WebDir "out"
$OtaDir = Join-Path $RepoRoot "data\ota"

if (-not ($Version -match '^[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9]+)?$')) {
    throw "版本号格式不合法：$Version（示例：1.0.1）"
}

$CleanApiBase = $ApiBase.TrimEnd("/")
$WsBase = $CleanApiBase -replace "^https://", "wss://" -replace "^http://", "ws://"

Write-Host "[1/4] 正在构建智脉笔记 v$Version 静态热更新包（API: $CleanApiBase）..." -ForegroundColor Cyan
$env:CAPACITOR_BUILD = "1"
$env:NEXT_PUBLIC_STATIC_EXPORT = "1"
$env:NEXT_PUBLIC_APP_WEB_VERSION = $Version
$env:NEXT_PUBLIC_API_BASE_URL = $CleanApiBase
$env:NEXT_PUBLIC_WS_BASE = $WsBase
$env:NEXT_PUBLIC_WEB_BASE_URL = $CleanApiBase
Push-Location $WebDir
try {
    if (Test-Path ".next") { Remove-Item -Recurse -Force ".next" }
    if (Test-Path "out") { Remove-Item -Recurse -Force "out" }
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "前端静态构建失败（exit $LASTEXITCODE）" }
} finally {
    Pop-Location
    Remove-Item Env:CAPACITOR_BUILD -ErrorAction SilentlyContinue
    Remove-Item Env:NEXT_PUBLIC_STATIC_EXPORT -ErrorAction SilentlyContinue
    Remove-Item Env:NEXT_PUBLIC_APP_WEB_VERSION -ErrorAction SilentlyContinue
    Remove-Item Env:NEXT_PUBLIC_API_BASE_URL -ErrorAction SilentlyContinue
    Remove-Item Env:NEXT_PUBLIC_WS_BASE -ErrorAction SilentlyContinue
    Remove-Item Env:NEXT_PUBLIC_WEB_BASE_URL -ErrorAction SilentlyContinue
}

if (-not (Test-Path (Join-Path $OutDir "index.html"))) {
    throw "构建目录缺少 out/index.html，请检查 Next.js 静态导出配置。"
}

Write-Host "[2/4] 正在打包 POSIX 标准 ZIP 资源包..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $OtaDir | Out-Null
$ZipName = "zhimai-web-$Version.zip"
$ZipPath = Join-Path $OtaDir $ZipName
if (Test-Path $ZipPath) { Remove-Item -Force $ZipPath }
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$OutRootFull = (Resolve-Path $OutDir).Path.TrimEnd("\", "/")
$ZipArchive = [System.IO.Compression.ZipFile]::Open($ZipPath, [System.IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($f in (Get-ChildItem -Path $OutRootFull -Recurse -File)) {
        $rel = $f.FullName.Substring($OutRootFull.Length + 1).Replace("\", "/")
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
            $ZipArchive,
            $f.FullName,
            $rel,
            [System.IO.Compression.CompressionLevel]::Optimal
        ) | Out-Null
    }
} finally {
    $ZipArchive.Dispose()
}

Write-Host "[3/4] 正在计算 SHA-256 校验值并写入 latest.json..." -ForegroundColor Cyan
$Hash = (Get-FileHash -Path $ZipPath -Algorithm SHA256).Hash.ToLowerInvariant()
$SizeBytes = (Get-Item $ZipPath).Length
$PublishedAt = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")

$Manifest = [ordered]@{
    version              = $Version
    minNativeVersionCode = $MinNativeVersionCode
    releaseNotes         = $Notes
    mandatory            = [bool]$Mandatory
    fileName             = $ZipName
    sha256               = $Hash
    sizeBytes            = $SizeBytes
    publishedAt          = $PublishedAt
}
$ManifestJson = $Manifest | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText((Join-Path $OtaDir "latest.json"), $ManifestJson, (New-Object System.Text.UTF8Encoding($false)))

Write-Host "[4/4] 热更新包构建完成！" -ForegroundColor Green
Write-Host "  资源包 : $ZipPath ($([math]::Round($SizeBytes / 1MB, 2)) MB)"
Write-Host "  SHA256 : $Hash"
Write-Host "  清单   : $(Join-Path $OtaDir 'latest.json')"
Write-Host ""
Write-Host "上传至阿里云示例：" -ForegroundColor Yellow
Write-Host "  scp -r `"$OtaDir\*`" root@47.102.215.236:/opt/scholarpulse/data/ota/"
