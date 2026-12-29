# Sets up the PC bridge on a Windows PC that has never had it: Git, Node.js and Chrome when missing, a small copy of the site,
# a new private site key and the background task. Safe to run again: it updates the copy and keeps the key.
#   irm https://raw.githubusercontent.com/garrdetto/thelibrary/main/scripts/pc-bridge/setup.ps1 | iex
& {
  $folder = Join-Path $HOME 'thelibrary-bridge'
  $repo = 'https://github.com/garrdetto/thelibrary.git'

  function Update-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') + ';' + $env:Path }
  function Stop-Setup($message) { Write-Host "`nSetup stopped: $message" -ForegroundColor Red }
  function Install-Tool($name, $id, $page, [scriptblock]$found) {
    if (& $found) { Write-Host "$name is installed."; return $true }
    if (Get-Command winget -ErrorAction SilentlyContinue) {
      Write-Host "Installing $name. Choose Yes if Windows asks for permission."
      winget install --id $id --exact --source winget --silent --accept-package-agreements --accept-source-agreements | Out-Host
      Update-Path
    }
    if (& $found) { return $true }
    Stop-Setup "$name could not be installed. Install it from $page, open a new PowerShell window and run this again."
    return $false
  }
  $hasNode = { (Get-Command node -ErrorAction SilentlyContinue) -and [int]((node --version) -replace '^v(\d+).*', '$1') -ge 22 }
  $hasChrome = { @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA) | Where-Object { $_ -and (Test-Path (Join-Path $_ 'Google\Chrome\Application\chrome.exe')) } }

  if (-not (Install-Tool 'Git' 'Git.Git' 'https://git-scm.com/download/win' { Get-Command git -ErrorAction SilentlyContinue })) { return }
  if (-not (Install-Tool 'Node.js' 'OpenJS.NodeJS.LTS' 'https://nodejs.org' $hasNode)) { return }
  if (-not (Install-Tool 'Google Chrome' 'Google.Chrome' 'https://www.google.com/chrome' $hasChrome)) { return }

  if (Test-Path (Join-Path $folder '.git')) {
    Write-Host "Updating $folder"
    git -C $folder fetch origin main
    if ($LASTEXITCODE -eq 0) { git -C $folder merge --ff-only origin/main }
  } elseif (Test-Path $folder) {
    Stop-Setup "$folder already exists and is not a copy of the site. Rename it and run this again."; return
  } else {
    Write-Host "Copying the bridge to $folder"
    git clone --filter=blob:none --sparse --single-branch --branch main $repo $folder
    if ($LASTEXITCODE -eq 0) { git -C $folder sparse-checkout set scripts }
  }
  if ($LASTEXITCODE -ne 0) { Stop-Setup 'the copy of the site did not download. The lines above say why.'; return }

  Push-Location $folder
  try {
    Write-Host 'Installing what the bridge needs. This can take a few minutes.'
    npx.cmd --yes pnpm@10 install --frozen-lockfile --ignore-scripts
    if ($LASTEXITCODE -ne 0) { Stop-Setup 'the install did not finish. The lines above say why.'; return }

    $settings = Join-Path $folder '.env'
    $key = if (Test-Path $settings) { (Get-Content $settings | Where-Object { $_ -match '^AXIOM_RADAR_TOKEN=.{24,}' } | Select-Object -First 1) -replace '^AXIOM_RADAR_TOKEN=', '' }
    if (-not $key) {
      $bytes = New-Object byte[] 32
      $random = [Security.Cryptography.RandomNumberGenerator]::Create(); $random.GetBytes($bytes); $random.Dispose()
      $key = -join ($bytes | ForEach-Object { $_.ToString('x2') })
      Add-Content -Path $settings -Value "AXIOM_RADAR_TOKEN=$key" -Encoding Ascii
    }

    Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -like '*pc-bridge*image-worker.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
    Start-Sleep -Seconds 3
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $folder 'scripts\pc-bridge\autostart.ps1')
    if ($LASTEXITCODE -ne 0) { Stop-Setup 'the background task could not be created. The lines above say why.'; return }
    Set-Clipboard -Value $key
  } finally { Pop-Location }

  Write-Host "`nThe bridge is running on $env:COMPUTERNAME. One step is left: give the site this PC's key." -ForegroundColor Green
  Write-Host 'The key is on your clipboard. Do not send it to anyone.'
  Write-Host '1. In Cloudflare, open Workers & Pages > thelibrary > Settings > Variables and Secrets.'
  Write-Host '2. Edit AXIOM_RADAR_TOKEN, paste the key as its value and choose Deploy.'
  Write-Host 'This also shuts out any older PC that used the previous key.'
}
