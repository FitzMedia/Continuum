@echo off
setlocal EnableExtensions
cd /d "%~dp0CONTINUUM SYSTEM"
title Continuum

echo.
echo Starting Continuum...
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo ERROR: Node.js was not found.
  echo Install Node.js 20 or newer from https://nodejs.org and try again.
  echo.
  pause
  exit /b 1
)

for /f %%V in ('node -p "Number(process.versions.node.split('.')[0])"') do set "NODE_MAJOR=%%V"
if not defined NODE_MAJOR (
  echo ERROR: Node.js version could not be read.
  pause
  exit /b 1
)
if %NODE_MAJOR% LSS 20 (
  echo ERROR: Node.js 20 or newer is required. Installed major version: %NODE_MAJOR%
  pause
  exit /b 1
)

if not exist "launcher.js" (
  echo ERROR: CONTINUUM SYSTEM\launcher.js is missing.
  pause
  exit /b 1
)

node "launcher.js"
set "RESULT=%ERRORLEVEL%"
if not "%RESULT%"=="0" (
  echo.
  echo Startup failed. The complete error is shown above.
  echo.
  pause
)
exit /b %RESULT%
