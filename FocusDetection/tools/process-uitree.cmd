@echo off
setlocal
node "%~dp0process-uitree.js" %*
exit /b %errorlevel%
