@echo off
rem Starts the workspace without any checks. Run setup.cmd once first to install everything.
rem Optional: run.cmd 8010   (another port)
setlocal
set "PORT=%~1"
if "%PORT%"=="" set "PORT=8000"
cd /d "%~dp0"
if not exist "backend\.venv\Scripts\python.exe" (
  echo backend\.venv is missing. Run setup.cmd once to set everything up.
  exit /b 1
)
if not exist "frontend\dist\index.html" (
  echo frontend\dist is missing. Run setup.cmd once to build the frontend.
  exit /b 1
)
echo Cortekz workspace: http://127.0.0.1:%PORT%  (Ctrl+C to stop)
if not defined CORTEKZ_NO_BROWSER start "" /b powershell.exe -NoProfile -Command "Start-Sleep 3; Start-Process 'http://127.0.0.1:%PORT%'"
"backend\.venv\Scripts\python.exe" -m uvicorn backend.app.main:app --host 127.0.0.1 --port %PORT%
