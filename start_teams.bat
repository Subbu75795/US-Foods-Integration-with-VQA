@echo off
setlocal
cd /d "%~dp0"
title US Foods IT Help - Bridge Server (Port 3002)

echo ================================================================
echo   US Foods IT Help - Enterprise Channel & VQA Live Bridge
echo   Teams Channel Tab + Bridge Server
echo ================================================================
echo.
echo Local Port:    3002
echo Teams Package: US-Foods-IT-Help.zip
echo.

REM Free port 3002 if previously in use
for /f "tokens=5" %%a in ('netstat -aon ^| findstr :3002 ^| findstr LISTENING') do (
    echo Freeing port 3002 (PID %%a)...
    taskkill /F /PID %%a >nul 2>&1
)

REM Start VQA Python Backend (Audio Streaming + Voice Analysis) on port 5989 if not already running
if exist "backend copy\venv\Scripts\python.exe" (
    netstat -aon | findstr :5989 | findstr LISTENING >nul 2>&1
    if %ERRORLEVEL% NEQ 0 (
        echo Starting VQA Backend (Audio Streamer / AI Analysis) on http://localhost:5989 ...
        start "VQA Backend (5989)" /min cmd /c "cd /d "%~dp0backend copy" && call venv\Scripts\activate.bat && python app.py"
    )
)

REM Start Wipro Audio Streamer (Electron) on port 4545 if not already running
if exist "audio-streamer-app\node_modules\electron" (
    netstat -aon | findstr :4545 | findstr LISTENING >nul 2>&1
    if %ERRORLEVEL% NEQ 0 (
        echo Starting Wipro Audio Streamer (Electron) on http://localhost:4545 ...
        start "Wipro Audio Streamer (4545)" cmd /c "cd /d "%~dp0audio-streamer-app" && set ELECTRON_RUN_AS_NODE=&& npm start"
    )
)

REM Start VQA Frontend Dashboard on port 5173 if not already running
netstat -aon | findstr :5173 | findstr LISTENING >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo Starting VQA Frontend Dashboard on http://localhost:5173 ...
    start "VQA Dashboard (5173)" /min cmd /c npm run start
)

echo Starting US Foods Bridge Server + Self-Healing Tunnel on port 3002...
node TeamsVQA/server.mjs
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo [ERROR] Server encountered an error.
    pause
)
