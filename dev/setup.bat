@echo off
rem Local WordPress with the plugin, for Windows. Double-click to start it.
rem   dev\setup.bat stop     stop it, keep everything
rem   dev\setup.bat reset    delete the local site
rem   dev\setup.bat zip      make the plugin zip for WordPress
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup.ps1" %*
set RESULT=%ERRORLEVEL%
echo.
pause
exit /b %RESULT%
