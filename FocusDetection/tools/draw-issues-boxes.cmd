@echo off
setlocal
python "%~dp0draw-issues-boxes.py" %*
exit /b %errorlevel%
