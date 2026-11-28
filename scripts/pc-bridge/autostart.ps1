param([switch]$Remove)

# Registers (or removes) the Windows task that keeps the PC image worker connected to the site whenever you are signed in:
# at sign-in and every five minutes it starts scripts/pc-bridge/image-worker.mjs with no window (a copy already running is kept).
# No administrator rights are needed. Run it from the folder that holds the site token (.env with AXIOM_RADAR_TOKEN):
#   powershell -ExecutionPolicy Bypass -File scripts\pc-bridge\autostart.ps1            install or refresh
#   powershell -ExecutionPolicy Bypass -File scripts\pc-bridge\autostart.ps1 -Remove    remove

$ErrorActionPreference = 'Stop'
$taskName = 'PC image bridge'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$launcher = Join-Path $PSScriptRoot 'image-worker-hidden.vbs'

if ($Remove) {
  if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -like '*pc-bridge*image-worker.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
    Write-Output "Removed the '$taskName' task and stopped the worker."
  } else {
    Write-Output "There is no '$taskName' task to remove."
  }
  exit 0
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js is not on PATH.' }
if (-not (Test-Path (Join-Path $root '.env')) -and -not $env:AXIOM_RADAR_TOKEN) { throw "No .env with AXIOM_RADAR_TOKEN in $root." }

$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "//B //Nologo `"$launcher`"" -WorkingDirectory $root
$atLogon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$repeat = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 2)
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger @($atLogon, $repeat) -Settings $settings -Description "Keeps the PC image worker in $root connected to the site, so pictures asked for on the site are made by Claude Code here." -Force | Out-Null
Start-ScheduledTask -TaskName $taskName

Write-Output "Installed the '$taskName' task for $env:USERNAME and started the worker. It checks in with the site every few seconds while you are signed in."
Write-Output "Log: $env:LOCALAPPDATA\pc-bridge\image-worker.log"
