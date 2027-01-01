@echo off
cd /d "%~dp0"
rem Build .venv on first run, or again if the folder was copied from another PC
".venv\Scripts\python.exe" -c "import flask" >nul 2>&1 || call install.bat auto || exit /b 1
".venv\Scripts\python.exe" nova_pen.py
pause
