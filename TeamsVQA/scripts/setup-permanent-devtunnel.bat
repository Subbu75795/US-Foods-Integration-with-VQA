@echo off
setlocal
cd /d "%~dp0..\.."
title US Foods IT Help - One-Time Permanent URL Setup

echo ================================================================
echo   US Foods IT Help - Permanent Static URL Setup (Dev Tunnels)
echo ================================================================
echo.

where devtunnel >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    if not exist "%LOCALAPPDATA%\Microsoft\WinGet\Links\devtunnel.exe" (
        echo Installing Microsoft Dev Tunnels CLI via winget...
        winget install Microsoft.devtunnel -e --accept-source-agreements --accept-package-agreements
        if %ERRORLEVEL% NEQ 0 (
            echo [ERROR] winget install failed. Please install Microsoft.devtunnel manually.
            pause
            exit /b 1
        )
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
