@echo off
setlocal
node "%~dp0history-data.js" %*
exit /b %errorlevel%
