@echo off
setlocal
set ELECTRON_RUN_AS_NODE=
set SS_LOG=%~dp0sidescroll.log
cd /d "%~dp0"

if not exist "node_modules\electron\dist\electron.exe" (
  echo Electron is not installed. Run "npm install" in this folder first.
  pause
  exit /b 1
)

start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
