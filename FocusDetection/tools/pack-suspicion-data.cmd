@echo off
setlocal
python "%~dp0pack-suspicion-data.py" %*
exit /b %errorlevel%
