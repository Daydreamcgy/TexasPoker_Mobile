# Install the newest APK to a connected Android device via ADB
$ErrorActionPreference = 'Stop'
$adb = 'D:\Android\sdk\platform-tools\adb.exe'
$apkDir = Join-Path (Split-Path -Parent $PSScriptRoot) 'apk'
$apk = Get-ChildItem -Path $apkDir -Filter 'TexasPoker-v*.apk' |
  Sort-Object LastWriteTime -Descending |
  Select-Object -First 1

if (-not $apk) {
  throw 'No APK found in the apk folder. Run npm run apk first.'
}

$deviceCount = (& $adb devices | Select-String -Pattern '\tdevice$').Count
if ($deviceCount -eq 0) {
  throw 'No Android device connected. Enable USB debugging (or wireless debugging) and connect the phone first.'
}

Write-Host "Installing $($apk.Name) ..."
& $adb install -r $apk.FullName
Write-Host 'Done.'
