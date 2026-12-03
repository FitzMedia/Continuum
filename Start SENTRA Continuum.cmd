@echo off
setlocal EnableExtensions
rem Find Continuum's program folder: normally "CONTINUUM SYSTEM" next to this
rem file, but also works when this file sits inside it, one level below the
rem install, or was saved somewhere else (then it looks in E:\CONTINUUM).
set "APPDIR="
for %%D in ("%~dp0CONTINUUM SYSTEM" "%~dp0." "%~dp0..\CONTINUUM SYSTEM" "%~dp0.." "E:\CONTINUUM\CONTINUUM SYSTEM" "E:\CONTINUUM") do (
  if not defined APPDIR if exist "%%~D\launcher.js" set "APPDIR=%%~fD"
)
if defined APPDIR goto :found
echo.
echo ERROR: Could not find Continuum's program files ^(launcher.js^).
echo This file is in: "%~dp0"
echo Put it in your Continuum folder, next to the "CONTINUUM SYSTEM" folder,
echo for example E:\CONTINUUM\%~nx0
echo.
pause
exit /b 1
:found
cd /d "%APPDIR%"
title Continuum v4.0.0

echo.
echo Starting Continuum...
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo ERROR: Node.js was not found.
  echo The existing Sentra build was not touched.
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


set "SENTRA_CONTINUUM_CORE_BRIDGE_HOST=127.0.0.1"
set "SENTRA_CONTINUUM_CORE_BRIDGE_PORT=14190"
set "SENTRA_CONTINUUM_CORE_TRANSPORT_LABEL=secure-ssh-tunnel"
set "SENTRA_CONTINUUM_CORE_REMOTE_LABEL=Sentra Online"

if exist "sentra-online-link.js" (
  node "sentra-online-link.js"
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
