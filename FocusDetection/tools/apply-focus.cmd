@echo off
setlocal
node "%~dp0apply-focus.js" %*
exit /b %errorlevel%
