@echo off
setlocal
node "%~dp0run-no-image-context-review.js" %*
exit /b %errorlevel%
