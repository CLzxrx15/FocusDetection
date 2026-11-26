@echo off
setlocal
node "%~dp0compare-experimental-results.js" %*
exit /b %errorlevel%
