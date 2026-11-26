@echo off
setlocal
python "%~dp0draw-focus-boxes.py" %*
exit /b %errorlevel%
