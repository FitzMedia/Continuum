@echo off
setlocal EnableExtensions
rem Puts a "Continuum" shortcut (with the Continuum icon) on your desktop and
rem in the Start menu. It starts "Start SENTRA Continuum.cmd" from this folder.
rem Safe to run again: it just replaces the shortcuts.

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"

if not exist "%ROOT%\Start SENTRA Continuum.cmd" (
  echo ERROR: "Start SENTRA Continuum.cmd" was not found next to this file.
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$root = $env:ROOT;" ^
  "$shell = New-Object -ComObject WScript.Shell;" ^
  "$places = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'));" ^
  "foreach ($dir in $places) {" ^
  "  $lnk = $shell.CreateShortcut((Join-Path $dir 'Continuum.lnk'));" ^
  "  $lnk.TargetPath = Join-Path $root 'Start SENTRA Continuum.cmd';" ^
  "  $lnk.WorkingDirectory = $root;" ^
  "  $icon = Join-Path $root 'CONTINUUM SYSTEM\continuum.ico';" ^
  "  if (Test-Path $icon) { $lnk.IconLocation = $icon + ',0' };" ^
  "  $lnk.Description = 'Start Continuum (Sentra creation studio)';" ^
  "  $lnk.Save();" ^
  "  Write-Host ('Created ' + (Join-Path $dir 'Continuum.lnk'))" ^
  "}"

if errorlevel 1 (
  echo.
  echo The shortcut could not be created. The error is shown above.
  pause
  exit /b 1
)
echo.
echo Done. Double-click "Continuum" on your desktop or in the Start menu.
timeout /t 4 >nul
exit /b 0
