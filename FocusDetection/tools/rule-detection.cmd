@echo off
setlocal
node "%~dp0rule-detection.js" %*
exit /b %errorlevel%
