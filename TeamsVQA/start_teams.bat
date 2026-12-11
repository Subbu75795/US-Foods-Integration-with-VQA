@echo off
setlocal
cd /d "%~dp0"
title ACT FAST IT HELP - Bridge Server & Ngrok Tunnel

echo ================================================================
echo   ACT FAST IT HELP - US Foods Enterprise Copilot
echo   Teams Personal Tab + Bridge Server + Permanent Tunnel
echo ================================================================
echo.
echo Tunnel Domain: anchor-fondly-caboose.ngrok-free.dev
echo Local Port:    3002
echo Teams Package: ACT-FAST-IT-HELP.zip
echo.

REM Free port 3002 if previously in use
for /f "tokens=5" %%a in ('netstat -aon ^| findstr :3002 ^| findstr LISTENING') do (
    echo Freeing port 3002 (PID %%a)...
    taskkill /F /PID %%a >nul 2>&1
)

echo Starting Node.js server with Ngrok permanent tunnel...
if exist "server.mjs" (
    node server.mjs
) else (
    node TeamsVQA/server.mjs
)
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo [ERROR] Server encountered an error.
    pause
)

