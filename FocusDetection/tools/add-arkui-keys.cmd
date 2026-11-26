@echo off
setlocal
node "%~dp0add-arkui-keys.js" %*
exit /b %errorlevel%
