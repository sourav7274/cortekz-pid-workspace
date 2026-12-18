@echo off
rem Sets up and starts the Cortekz workspace: checks dependencies, installs what is missing, creates backend\.env.
rem Options: -Port 8010  -NoBrowser  -Check
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup.ps1" %*
