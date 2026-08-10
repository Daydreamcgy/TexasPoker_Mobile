# One-click build: TexPoker Android APK with embedded Node.js server
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

# Android SDK / JDK
$env:JAVA_HOME = 'D:\Android\jdk21\jdk-21.0.2'
$env:ANDROID_HOME = 'D:\Android\sdk'
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:PATH = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:PATH"

# --- Auto version bump: patch version +1 on every build (0.1.0 -> 0.1.1) ---
function Write-Utf8NoBom([string]$Path, [string]$Content) {
    [System.IO.File]::WriteAllText($Path, $Content, (New-Object System.Text.UTF8Encoding($false)))
}

$versionFile = Join-Path $PSScriptRoot 'version.json'
$ver = Get-Content $versionFile -Raw | ConvertFrom-Json
$parts = $ver.version -split '\.'
$majorNum = [int]$parts[0]
$minorNum = [int]$parts[1]
$patchNum = [int]$parts[2] + 1
$newVersion = "$majorNum.$minorNum.$patchNum"
$newCode = [int]$ver.code + 1
Write-Host "Version: $($ver.version) -> $newVersion (code $newCode)"

$gradleFile = Join-Path $root 'android\app\build.gradle'
$g = Get-Content $gradleFile -Raw
$g = $g -replace 'versionCode \d+', "versionCode $newCode"
$g = $g -replace 'versionName "[^"]+"', "versionName `"$newVersion`""
Write-Utf8NoBom $gradleFile $g

# "德州扑克" built from Unicode code points to avoid PowerShell 5.1 script-encoding issues
$APP_NAME = "$([char]0x5FB7)$([char]0x5DDE)$([char]0x6251)$([char]0x514B)"

$capFile = Join-Path $root 'capacitor.config.ts'
$c = Get-Content $capFile -Raw
$c = $c -replace "appName: '[^']+'", "appName: '$APP_NAME v$newVersion'"
Write-Utf8NoBom $capFile $c

$stringsFile = Join-Path $root 'android\app\src\main\res\values\strings.xml'
$stringsXml = @"
<?xml version='1.0' encoding='utf-8'?>
<resources>
    <string name="app_name">$APP_NAME v$newVersion</string>
    <string name="title_activity_main">$APP_NAME v$newVersion</string>
    <string name="package_name">com.texpoker.mobile</string>
    <string name="custom_url_scheme">com.texpoker.mobile</string>
</resources>
"@
Write-Utf8NoBom $stringsFile $stringsXml

$pkgFile = Join-Path $root 'package.json'
$p = Get-Content $pkgFile -Raw
$p = $p -replace '"version": "[^"]+"', "`"version`": `"$newVersion`""
Write-Utf8NoBom $pkgFile $p

Write-Host '[1/5] Building frontend (vite)...'
npx vite build
if ($LASTEXITCODE -ne 0) { throw 'vite build failed' }

Write-Host '[2/5] Bundling backend for embedded Node (esbuild)...'
$nodejsDir = Join-Path $root 'dist\nodejs'
if (Test-Path -LiteralPath $nodejsDir) {
  [System.IO.Directory]::Delete($nodejsDir, $true)
}
New-Item -ItemType Directory -Path $nodejsDir -Force | Out-Null
npx esbuild mobile/mobile-entry.ts --bundle --platform=node --format=cjs --external:bridge --outfile="$nodejsDir\index.cjs"
if ($LASTEXITCODE -ne 0) { throw 'esbuild failed' }

$nodePkgJson = @'
{
  "name": "texpoker-mobile-server",
  "private": true,
  "version": "1.0.0",
  "main": "index.cjs"
}
'@
Write-Utf8NoBom -Path (Join-Path $nodejsDir 'package.json') -Content $nodePkgJson

$publicDir = Join-Path $nodejsDir 'public'
New-Item -ItemType Directory -Path $publicDir -Force | Out-Null
Get-ChildItem -Path (Join-Path $root 'dist') -Force |
  Where-Object { $_.Name -ne 'nodejs' } |
  Copy-Item -Destination $publicDir -Recurse -Force

Write-Host '[3/5] Syncing Capacitor...'
npx cap sync android
if ($LASTEXITCODE -ne 0) { throw 'cap sync failed' }

Write-Host '[4/5] Gradle build (first run downloads Gradle, may take a while)...'
Set-Location (Join-Path $root 'android')
& .\gradlew.bat assembleDebug
if ($LASTEXITCODE -ne 0) { throw 'gradle build failed' }

$apk = Join-Path $root 'android\app\build\outputs\apk\debug\app-debug.apk'
$outDir = Join-Path $root 'apk'
New-Item -ItemType Directory -Path $outDir -Force | Out-Null
$apkName = "TexasPoker-v$newVersion.apk"
Copy-Item -LiteralPath $apk -Destination (Join-Path $outDir $apkName) -Force

# Persist the bumped version only after a successful build
$verJson = @{ version = $newVersion; code = $newCode } | ConvertTo-Json
Write-Utf8NoBom $versionFile $verJson

Write-Host '[5/5] Done!'
Get-Item (Join-Path $outDir $apkName) | Select-Object FullName, @{ n = 'SizeMB'; e = { [math]::Round($_.Length / 1MB, 1) } }
