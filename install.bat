@echo off
cd /d "%~dp0"
echo Creating virtual environment (.venv)...
py -3 -m venv --clear .venv || goto :error
".venv\Scripts\python.exe" -m pip install -r requirements.txt || goto :error
echo.
echo Installed .NET SDKs (version 8 or newer is needed):
dotnet --list-sdks || echo .NET SDK was not found. Install .NET 8 SDK.
echo.
echo Python setup finished. Now run run.bat
if not "%~1"=="auto" pause
exit /b 0
:error
echo.
echo Setup failed. Check that Python is installed and internet is connected.
pause
exit /b 1
