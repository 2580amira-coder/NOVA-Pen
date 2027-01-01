@echo off
cd /d "%~dp0"
rem Run this on YOUR PC. The result needs no Python and no .NET on the other PC.
if not exist ".venv\Scripts\python.exe" call install.bat auto
".venv\Scripts\python.exe" -m pip install pyinstaller || goto :error
".venv\Scripts\python.exe" -m PyInstaller --noconfirm --clean --onedir --console --name NovaPen --add-data "static;static" nova_pen.py || goto :error
dotnet publish DesktopOverlay\NOVA.Pen.Overlay.csproj -c Release -r win-x64 --self-contained true -o dist\NovaPen\overlay || goto :error
echo.
echo DONE. Zip the folder dist\NovaPen and send it.
pause
exit /b 0
:error
echo.
echo BUILD FAILED. Copy the error text above.
pause
exit /b 1
