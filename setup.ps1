<#
.SYNOPSIS
  Checks dependencies, sets up the backend and frontend, and starts the Cortekz workspace.

.DESCRIPTION
  Safe to run every time. Each step is skipped when it is already up to date:
  1. Finds 64-bit Python 3.11-3.14 and Node.js 22.12+.
  2. Creates backend/.venv and installs backend/requirements.txt (again only when the file changes).
  3. Runs npm ci in frontend/ (again only when package-lock.json changes).
  4. Builds frontend/dist when any frontend source is newer than the last build.
  5. Creates backend/.env from backend/.env.example if it is missing.
  6. Starts the server and opens the browser once it answers.

.EXAMPLE
  .\setup.cmd
  .\setup.cmd -Port 8010 -NoBrowser
  .\setup.cmd -Check
#>
param(
  [int]$Port = 8000,
  [switch]$NoBrowser,
  [switch]$Check
)

# Native tools report errors through exit codes, which every step checks. "Stop" would turn their
# stderr output (warnings included) into fatal errors in Windows PowerShell 5.1.
$ErrorActionPreference = "Continue"
$Root = $PSScriptRoot
$Backend = Join-Path $Root "backend"
$Frontend = Join-Path $Root "frontend"
$Venv = Join-Path $Backend ".venv"
$VenvPython = Join-Path $Venv "Scripts\python.exe"

function Write-Step($text) { Write-Host "==> $text" -ForegroundColor Cyan }
function Write-Done($text) { Write-Host "    $text" -ForegroundColor DarkGray }
function Stop-Setup($text) {
  Write-Host ""
  Write-Host "Setup stopped: $text" -ForegroundColor Red
  exit 1
}
function Get-FileHashText($path) { (Get-FileHash -Algorithm SHA256 $path).Hash.ToLower() }

# Returns "major minor bits" for a Python executable, or $null if it does not run.
function Get-PythonInfo([string[]]$command) {
  try {
    $exe = $command[0]
    $rest = @()
    if ($command.Length -gt 1) { $rest = $command[1..($command.Length - 1)] }
    $out = & $exe @rest -c "import struct,sys;print(sys.version_info[0],sys.version_info[1],struct.calcsize('P')*8)" 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $out) { return $null }
    $parts = "$out".Trim().Split(" ")
    return [pscustomobject]@{ Major = [int]$parts[0]; Minor = [int]$parts[1]; Bits = [int]$parts[2] }
  } catch { return $null }
}

function Test-SupportedPython($info) {
  $info -and $info.Major -eq 3 -and $info.Minor -ge 11 -and $info.Minor -le 14 -and $info.Bits -eq 64
}

function Find-Python {
  $candidates = New-Object System.Collections.Generic.List[string]
  if (Get-Command py -ErrorAction SilentlyContinue) {
    foreach ($line in (& py -0p 2>$null)) {
      if ("$line" -match "([A-Za-z]:\\.+python\.exe)\s*$") { $candidates.Add($Matches[1]) }
    }
  }
  if (Get-Command uv -ErrorAction SilentlyContinue) {
    foreach ($version in "3.12", "3.13", "3.11") {
      $found = & uv python find $version 2>$null
      if ($LASTEXITCODE -eq 0 -and $found) { $candidates.Add("$found".Trim()) }
    }
  }
  foreach ($name in "python3.12", "python3.13", "python3.11", "python", "python3") {
    $cmd = Get-Command $name -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -notlike "*\WindowsApps\*") { $candidates.Add($cmd.Source) }
  }
  $best = $null
  foreach ($path in ($candidates | Select-Object -Unique)) {
    $info = Get-PythonInfo @($path)
    if (Test-SupportedPython $info) {
      # Prefer 3.12, the tested version, then the newest supported one.
      $score = if ($info.Minor -eq 12) { 100 } else { $info.Minor }
      if (-not $best -or $score -gt $best.Score) { $best = [pscustomobject]@{ Path = $path; Info = $info; Score = $score } }
    }
  }
  return $best
}

function Get-NewestWrite([string[]]$paths) {
  $newest = [datetime]::MinValue
  foreach ($path in $paths) {
    if (-not (Test-Path $path)) { continue }
    $item = Get-Item $path
    $files = if ($item.PSIsContainer) { Get-ChildItem $path -Recurse -File } else { @($item) }
    foreach ($file in $files) { if ($file.LastWriteTimeUtc -gt $newest) { $newest = $file.LastWriteTimeUtc } }
  }
  return $newest
}

Write-Host ""
Write-Host "Cortekz Drawing Workspace" -ForegroundColor White
Write-Host ""

# 1. Python
Write-Step "Checking Python"
$venvInfo = if (Test-Path $VenvPython) { Get-PythonInfo @($VenvPython) } else { $null }
if (Test-SupportedPython $venvInfo) {
  Write-Done "Using backend\.venv (Python $($venvInfo.Major).$($venvInfo.Minor))"
} else {
  $python = Find-Python
  if (-not $python) {
    Stop-Setup "64-bit Python 3.11 to 3.14 was not found. Install Python 3.12 from https://www.python.org/downloads/ and run this again."
  }
  Write-Done "Found Python $($python.Info.Major).$($python.Info.Minor) at $($python.Path)"
  if (Test-Path $Venv) {
    Write-Done "Replacing backend\.venv, which does not use a supported Python"
    Remove-Item -Recurse -Force $Venv
  }
  Write-Step "Creating backend\.venv"
  & $python.Path -m venv $Venv
  if ($LASTEXITCODE -ne 0) { Stop-Setup "could not create backend\.venv." }
}

# 2. Backend packages
$requirements = Join-Path $Backend "requirements.txt"
$requirementsStamp = Join-Path $Venv ".requirements.sha256"
$requirementsHash = Get-FileHashText $requirements
$installed = if (Test-Path $requirementsStamp) { (Get-Content $requirementsStamp -Raw).Trim() } else { "" }
if ($installed -ne $requirementsHash) {
  Write-Step "Installing backend packages"
  & $VenvPython -m pip --version *> $null
  if ($LASTEXITCODE -ne 0) {
    # Virtual environments made by uv have no pip.
    & $VenvPython -m ensurepip --upgrade *> $null
    if ($LASTEXITCODE -ne 0) { Stop-Setup "backend\.venv has no pip. Delete backend\.venv and run this again." }
  }
  & $VenvPython -m pip install --disable-pip-version-check -q -r $requirements
  if ($LASTEXITCODE -ne 0) { Stop-Setup "pip could not install backend\requirements.txt." }
  Set-Content -Path $requirementsStamp -Value $requirementsHash -Encoding ascii
} else {
  Write-Done "Backend packages are up to date"
}

# 3. Node.js and frontend packages
Write-Step "Checking Node.js"
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Stop-Setup "Node.js was not found. Install Node.js 22.12 or newer from https://nodejs.org/ and run this again."
}
$nodeVersion = (& node -v).Trim().TrimStart("v")
$nodeParts = $nodeVersion.Split(".")
$nodeMajor = [int]$nodeParts[0]; $nodeMinor = [int]$nodeParts[1]
if ($nodeMajor -lt 22 -or ($nodeMajor -eq 22 -and $nodeMinor -lt 12)) {
  Stop-Setup "Node.js $nodeVersion is too old. Install Node.js 22.12 or newer from https://nodejs.org/."
}
Write-Done "Node.js $nodeVersion"

$lock = Join-Path $Frontend "package-lock.json"
$modules = Join-Path $Frontend "node_modules"
$lockStamp = Join-Path $modules ".package-lock.sha256"
$lockHash = Get-FileHashText $lock
$installedLock = if (Test-Path $lockStamp) { (Get-Content $lockStamp -Raw).Trim() } else { "" }
if ($installedLock -ne $lockHash) {
  Write-Step "Installing frontend packages"
  & npm.cmd --prefix $Frontend ci --no-audit --no-fund --loglevel=error
  if ($LASTEXITCODE -ne 0) { Stop-Setup "npm ci failed in frontend\." }
  Set-Content -Path $lockStamp -Value $lockHash -Encoding ascii
} else {
  Write-Done "Frontend packages are up to date"
}

# 4. Frontend build
$built = Join-Path $Frontend "dist\index.html"
$sources = "src", "index.html", "package-lock.json", "vite.config.ts", "tsconfig.json" | ForEach-Object { Join-Path $Frontend $_ }
if (-not (Test-Path $built) -or (Get-NewestWrite $sources) -gt (Get-Item $built).LastWriteTimeUtc) {
  Write-Step "Building the frontend"
  & npm.cmd --prefix $Frontend run build --silent
  if ($LASTEXITCODE -ne 0) { Stop-Setup "the frontend build failed." }
} else {
  Write-Done "Frontend build is up to date"
}

# 5. Gateway settings
$envFile = Join-Path $Backend ".env"
if (-not (Test-Path $envFile)) {
  Copy-Item (Join-Path $Backend ".env.example") $envFile
  Write-Host ""
  Write-Host "Created backend\.env from backend\.env.example. Add ANTHROPIC_BASE_URL and ANTHROPIC_API_KEY to it to enable analysis," -ForegroundColor Yellow
  Write-Host "then restart. Upload, review and export work without them." -ForegroundColor Yellow
} else {
  $settings = Get-Content $envFile | Where-Object { $_ -match "^\s*(ANTHROPIC_BASE_URL|ANTHROPIC_API_KEY)\s*=\s*\S" }
  if (@($settings).Count -lt 2) {
    Write-Host ""
    Write-Host "backend\.env has no gateway URL or key yet: analysis is off until you add them and restart." -ForegroundColor Yellow
  } else {
    Write-Done "Gateway settings found in backend\.env"
  }
}

if ($Check) {
  Write-Host ""
  Write-Host "Everything is installed. Run .\run.cmd to start the workspace." -ForegroundColor Green
  exit 0
}

# 6. Start
$url = "http://127.0.0.1:$Port"
$busy = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue
if ($busy) {
  try {
    Invoke-RestMethod "$url/api/health" -TimeoutSec 2 | Out-Null
    Write-Host ""
    Write-Host "The workspace is already running at $url" -ForegroundColor Green
    if (-not $NoBrowser) { Start-Process $url }
    exit 0
  } catch {
    Stop-Setup "port $Port is used by another program. Run .\setup.cmd -Port 8010 to use another port."
  }
}

Write-Step "Starting the workspace at $url (Ctrl+C to stop)"
$server = Start-Process -FilePath $VenvPython -NoNewWindow -PassThru -WorkingDirectory $Root `
  -ArgumentList "-m", "uvicorn", "backend.app.main:app", "--host", "127.0.0.1", "--port", "$Port"
try {
  $ready = $false
  for ($i = 0; $i -lt 60 -and -not $server.HasExited; $i++) {
    try { Invoke-RestMethod "$url/api/health" -TimeoutSec 1 | Out-Null; $ready = $true; break } catch { Start-Sleep -Milliseconds 500 }
  }
  if ($ready) {
    Write-Host ""
    Write-Host "Ready: $url" -ForegroundColor Green
    if (-not $NoBrowser) { Start-Process $url }
  }
  $server.WaitForExit()
} finally {
  if (-not $server.HasExited) { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue }
}
exit $server.ExitCode
