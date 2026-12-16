@echo off
setlocal
cd /d "%~dp0..\.."
title US Foods IT Help - One-Time Permanent URL Setup

echo ================================================================
echo   US Foods IT Help - Permanent Static URL Setup (Dev Tunnels)
echo ================================================================
echo.

set "DT_FOUND="
where devtunnel >nul 2>&1 && set "DT_FOUND=1"
if exist "%LOCALAPPDATA%\Microsoft\WinGet\Links\devtunnel.exe" set "DT_FOUND=1"
for /d %%D in ("%LOCALAPPDATA%\Microsoft\WinGet\Packages\Microsoft.devtunnel*") do (
    if exist "%%D\devtunnel.exe" set "DT_FOUND=1"
)

if not defined DT_FOUND (
    echo Installing Microsoft Dev Tunnels CLI via winget...
    winget install Microsoft.devtunnel -e --accept-source-agreements --accept-package-agreements
    if exist "%LOCALAPPDATA%\Microsoft\WinGet\Links\devtunnel.exe" set "DT_FOUND=1"
    for /d %%D in ("%LOCALAPPDATA%\Microsoft\WinGet\Packages\Microsoft.devtunnel*") do (
        if exist "%%D\devtunnel.exe" set "DT_FOUND=1"
    )
    if not defined DT_FOUND (
        echo [ERROR] Microsoft.devtunnel install failed. Please install it manually.
        pause
        exit /b 1
    )
)

node TeamsVQA/scripts/init-devtunnel.mjs
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo [ERROR] Permanent tunnel setup failed.
    pause
    exit /b 1
)

echo.
echo Setup complete! You can now start/stop "npm run teams" anytime without the URL ever changing.
pause
