@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-uitree-pipeline.ps1" %*
exit /b %errorlevel%
