# Stream phone logs related to the app / embedded Node server
$adb = 'D:\Android\sdk\platform-tools\adb.exe'
$deviceCount = (& $adb devices | Select-String -Pattern '\tdevice$').Count
if ($deviceCount -eq 0) {
  throw 'No Android device connected.'
}

& $adb logcat -c
Write-Host 'Watching logs (Ctrl+C to stop)...'
& $adb logcat -v time |
  Select-String -Pattern 'AndroidRuntime|FATAL EXCEPTION|Nodejs|texpoker|System.err|Console|chromium' |
  ForEach-Object { $_.Line }
