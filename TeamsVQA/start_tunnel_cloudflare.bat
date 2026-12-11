@echo off
setlocal
cd /d "%~dp0"
echo ================================================================
echo   Starting Cloudflare Tunnel for Microsoft Teams (Port 3002)
echo ================================================================
echo.
echo [*] Forwarding to Teams VQA Bridge on http://localhost:3002
echo [*] IMPORTANT: Keep this window running while using Teams!
echo.
npx --yes cloudflared tunnel --protocol http2 --url http://localhost:3002
pause

