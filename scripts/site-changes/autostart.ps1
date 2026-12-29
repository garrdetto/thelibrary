param([switch]$Remove)

# Keeps the Site changes bridge connected with no window: a Windows task starts scripts/site-changes/bridge.mjs at sign-in and
# looks again every five minutes (a copy already running is kept). No administrator rights are needed.
#   powershell -ExecutionPolicy Bypass -File scripts\site-changes\autostart.ps1            turn on, or restart with the current code
#   powershell -ExecutionPolicy Bypass -File scripts\site-changes\autostart.ps1 -Remove    turn off

$ErrorActionPreference = 'Stop'
$taskName = 'Site changes bridge'
$bridge = Join-Path $PSScriptRoot 'bridge.mjs'
$launcher = Join-Path $PSScriptRoot 'bridge-hidden.vbs'
$log = Join-Path $env:USERPROFILE '.site-changes\bridge.log'

function Get-Bridge { @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -match 'site-changes[\\/]bridge\.mjs"?\s+run' }) }
function Test-BridgeBusy($process) { @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $($process.ProcessId)" | Where-Object { $_.Name -notin 'conhost.exe', 'claude.exe' -and $_.CommandLine -notmatch 'tiktok-worker\.mjs' }).Count -gt 0 }
function Stop-Bridge { foreach ($process in Get-Bridge) { & taskkill.exe /PID $process.ProcessId /T /F | Out-Null } }

if ($Remove) {
  if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $taskName -Confirm:$false }
  Stop-Bridge
  Write-Output 'The Site changes bridge is off. Requests run on GitHub until you start it again.'
  exit 0
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js is not on PATH.' }

$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "//B //Nologo `"$launcher`"" -WorkingDirectory $PSScriptRoot
$atLogon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$repeat = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 2)
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger @($atLogon, $repeat) -Settings $settings -Description 'Keeps this PC connected to Admin > Site changes, so requests run in Claude Code here.' -Force | Out-Null

if (@(Get-Bridge | Where-Object { Test-BridgeBusy $_ }).Count) {
  Write-Output 'The bridge is working on a request, so it was left running. Start it again afterwards to pick up new code.'
  exit 0
}
Stop-Bridge
$before = if (Test-Path $log) { @(Get-Content $log).Count } else { 0 }
Start-ScheduledTask -TaskName $taskName

$news = @()
for ($try = 0; $try -lt 30 -and $news.Count -lt 2; $try++) {
  Start-Sleep -Seconds 1
  if (Test-Path $log) { $news = @(Get-Content $log -Encoding UTF8 | Select-Object -Skip $before) }
}
if (-not (Get-Bridge)) { throw "The bridge did not start. Run this to see why: node `"$bridge`" run" }

Write-Output 'The Site changes bridge is running with no window, and starts by itself when you sign in to Windows.'
if ($news.Count) { Write-Output "Status: $($news[-1] -replace '^\[[^\]]*\]\s*', '')" }
Write-Output "Key for Admin > Site changes: $(& node $bridge code)"
Write-Output "Log: $log"
Write-Output 'You can close this window.'
