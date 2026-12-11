@echo off
setlocal
cd /d "%~dp0"
echo ================================================================
echo   Starting Permanent Tunnel for Microsoft Teams (Port 3002)
echo ================================================================
echo.
echo Domain: anchor-fondly-caboose.ngrok-free.dev
echo.
node scripts/start-ngrok.mjs
pause
