@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0capture-hdc-ui.ps1" %*
exit /b %errorlevel%
