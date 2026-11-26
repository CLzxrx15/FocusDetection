@echo off
setlocal
node "%~dp0detect-focus-penetration.js" %*
exit /b %errorlevel%
