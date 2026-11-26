@echo off
setlocal
node "%~dp0run-mutation-experiment-pipeline.js" %*
exit /b %errorlevel%
