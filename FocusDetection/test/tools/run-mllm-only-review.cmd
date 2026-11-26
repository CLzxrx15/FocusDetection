@echo off
setlocal
node "%~dp0run-mllm-only-review.js" %*
exit /b %errorlevel%
