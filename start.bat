@echo off
setlocal
cd /d "%~dp0"

if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" -m decisions_and_dragons %*
    exit /b %ERRORLEVEL%
)

where py >nul 2>nul
if %ERRORLEVEL%==0 (
    py -3 -m decisions_and_dragons %*
    exit /b %ERRORLEVEL%
)

where python >nul 2>nul
if %ERRORLEVEL%==0 (
    python -m decisions_and_dragons %*
    exit /b %ERRORLEVEL%
)

echo Python 3.10+ is required. Install Python from https://www.python.org/ and try again.
exit /b 1
