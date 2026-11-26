@echo off
setlocal
node "%~dp0run-no-source-context-review.js" %*
exit /b %errorlevel%
