param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('open', 'shot', 'log', 'tap')]
  [string]$Action,
  [string]$Arg
)

$adb = 'D:\Android\sdk\platform-tools\adb.exe'
$root = Split-Path -Parent $PSScriptRoot
$outDir = Join-Path $root 'phone-shots'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

switch ($Action) {
  'open' {
    $ip = (Get-NetIPAddress -AddressFamily IPv4 |
      Where-Object { $_.InterfaceAlias -match 'WLAN|Wi-Fi|无线' -and $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
      Select-Object -First 1).IPAddress
    if (-not $ip) { $ip = '10.1.4.196' }
    $html = "<meta http-equiv='refresh' content='0; url=http://${ip}:5199'><a href='http://${ip}:5199'>open</a>"
    $tmp = Join-Path $env:TEMP 'codex_phone_open.html'
    [System.IO.File]::WriteAllText($tmp, $html)
    & $adb push $tmp /sdcard/codex_open.html | Out-Null
    & $adb shell am start -a android.intent.action.VIEW -d file:///sdcard/codex_open.html -t text/html
    Write-Host "Opened http://${ip}:5199 on phone"
  }
  'shot' {
    $name = if ($Arg) { $Arg } else { (Get-Date -Format 'HHmmss') }
    & $adb shell screencap -p /sdcard/codex_shot.png
    & $adb pull /sdcard/codex_shot.png (Join-Path $outDir "$name.png") | Out-Null
    Write-Host (Join-Path $outDir "$name.png")
  }
  'log' {
    & $adb logcat -d -v brief *:E 2>&1 | Select-Object -Last 100
  }
  'tap' {
    if (-not $Arg -or $Arg -notmatch '^\d+,\d+$') { throw '用法: phone.ps1 tap x,y' }
    $parts = $Arg -split ','
    & $adb shell input tap $parts[0] $parts[1]
  }
}
