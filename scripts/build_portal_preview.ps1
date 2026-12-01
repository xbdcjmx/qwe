$ErrorActionPreference = 'Stop'
$previewRoot = Join-Path $env:LOCALAPPDATA 'ScholarPulse\portal-preview'
$bin = Join-Path $previewRoot 'bin'
$expanded = Join-Path $previewRoot 'sdk'
$package = Join-Path $previewRoot 'webview2.zip'
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
New-Item -ItemType Directory -Force -Path $bin | Out-Null

$core = Join-Path $expanded 'lib\net462\Microsoft.Web.WebView2.Core.dll'
$forms = Join-Path $expanded 'lib\net462\Microsoft.Web.WebView2.WinForms.dll'
$loader = Join-Path $expanded 'runtimes\win-x64\native\WebView2Loader.dll'
if (!(Test-Path -LiteralPath $core) -or !(Test-Path -LiteralPath $forms) -or !(Test-Path -LiteralPath $loader)) {
    curl.exe -fsSL --max-time 40 --retry 2 -o $package 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3179.45/microsoft.web.webview2.1.0.3179.45.nupkg'
    if ($LASTEXITCODE -ne 0) { throw 'Could not fetch WebView2 SDK' }
    Expand-Archive -LiteralPath $package -DestinationPath $expanded -Force
}

$exe = Join-Path $bin 'PortalPreview.exe'
$source = Join-Path $PSScriptRoot 'PortalPreview.cs'
& (Join-Path $framework 'csc.exe') /nologo /target:winexe /platform:x64 "/out:$exe" "/reference:$core" "/reference:$forms" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll $source
if ($LASTEXITCODE -ne 0) { throw 'Could not compile the preview browser' }
Copy-Item -LiteralPath $core,$forms,$loader -Destination $bin -Force
$exe
