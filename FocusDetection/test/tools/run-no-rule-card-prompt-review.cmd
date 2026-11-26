@echo off
setlocal
node "%~dp0run-no-rule-card-prompt-review.js" %*
exit /b %errorlevel%
