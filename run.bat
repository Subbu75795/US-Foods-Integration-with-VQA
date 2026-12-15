@echo off
setlocal enabledelayedexpansion

:: ============================================================================
:: US Foods VQA + Microsoft Teams Integration - One-Click Setup & Run
:: ============================================================================
:: Starts all components cleanly after cloning USF_VQA:
::   1. VQA Frontend (React/Vite)       -> http://localhost:5173/frontend_vqa_live/
::   2. VQA Backend (Flask/Socket.IO)   -> http://localhost:5989
::   3. Audio Streamer (Electron)       -> http://localhost:4545 -> localhost:5989
::   4. Teams VQA Bridge (US Foods)     -> http://localhost:3002 (+ Public Tunnel)
:: ============================================================================

set "ROOT=%~dp0"
cd /d "%ROOT%"

echo.
echo ================================================================
echo   US Foods VQA End-to-End ^& Teams Integration - Setup ^& Run
echo ================================================================
echo.

echo [1/8] Checking prerequisites...
where python >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Python 3.10+ is required in PATH.
    pause
    exit /b 1
)
where node >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Node.js 18+ is required in PATH.
    pause
    exit /b 1
)
echo         Python & Node.js: OK
echo.

echo [2/8] Ensuring local .env templates exist...
if not exist "%ROOT%.env" if exist "%ROOT%.env.example" copy /Y "%ROOT%.env.example" "%ROOT%.env" >nul
if not exist "%ROOT%backend copy\.env" if exist "%ROOT%backend copy\.env.example" copy /Y "%ROOT%backend copy\.env.example" "%ROOT%backend copy\.env" >nul
if not exist "%ROOT%TeamsVQA\.env" if exist "%ROOT%TeamsVQA\.env.example" copy /Y "%ROOT%TeamsVQA\.env.example" "%ROOT%TeamsVQA\.env" >nul

echo [3/8] Setting up VQA Frontend...
cd /d "%ROOT%"
if not exist "%ROOT%node_modules\" (
    call npm install
    if %errorlevel% neq 0 (
        echo [ERROR] npm install failed for root frontend.
        pause
        exit /b 1
    )
)
call npm run build
if %errorlevel% neq 0 (
    echo [ERROR] Frontend build failed.
    pause
    exit /b 1
)
echo         VQA Frontend build: OK
echo.

echo [4/8] Setting up Teams VQA Bridge dependencies...
set "TEAMS_VQA_DIR=%ROOT%TeamsVQA"
cd /d "%TEAMS_VQA_DIR%"
if not exist "%TEAMS_VQA_DIR%\node_modules\" (
    call npm install
    if %errorlevel% neq 0 (
        echo [ERROR] npm install failed for TeamsVQA.
        pause
        exit /b 1
    )
)
echo         TeamsVQA dependencies: OK
echo.

echo [5/8] Setting up VQA Python Backend (port 5989)...
set "BACKEND_DIR=%ROOT%backend copy"
if not exist "%BACKEND_DIR%\venv\" (
    python -m venv "%BACKEND_DIR%\venv"
    if %errorlevel% neq 0 (
        echo [ERROR] Failed to create venv in backend copy.
        pause
        exit /b 1
    )
    call "%BACKEND_DIR%\venv\Scripts\activate.bat"
    pip install -r "%BACKEND_DIR%\requirements.txt"
    if %errorlevel% neq 0 (
        echo [ERROR] pip install failed for backend copy.
        pause
        exit /b 1
    )
    call deactivate
)
echo         VQA Backend environment: OK
echo.

echo [6/8] Setting up Audio Streamer (Electron)...
set "STREAMER_DIR=%ROOT%audio-streamer-app"
cd /d "%STREAMER_DIR%"
if not exist "%STREAMER_DIR%\node_modules\" (
    call npm install
    if %errorlevel% neq 0 (
        echo [ERROR] npm install failed for audio-streamer-app.
        pause
        exit /b 1
    )
)
echo         Audio Streamer dependencies: OK
echo.

echo [7/8] Launching VQA Backend (5989), Audio Streamer (4545), Teams Bridge (3002), and Frontend (5173)...
cd /d "%BACKEND_DIR%"
start "VQA Backend (5989)" cmd /k "call venv\Scripts\activate.bat && python app.py"

timeout /t 3 /nobreak >nul

cd /d "%STREAMER_DIR%"
start "Wipro Audio Streamer (4545)" cmd /k "set ELECTRON_RUN_AS_NODE=&& npm start"

cd /d "%ROOT%"
start "US Foods Teams Bridge (3002)" cmd /k "npm run teams"
start "VQA Frontend (5173)" cmd /k "npm run start"

echo.
echo [8/8] All services launched!
echo ================================================================
echo   VQA Frontend     : http://localhost:5173/frontend_vqa_live/
echo   VQA Backend      : http://localhost:5989
echo   Audio Streamer   : http://localhost:4545  (connects to 5989)
echo   Teams VQA Bridge : http://localhost:3002  (US-Foods-IT-Help.zip)
echo ================================================================
pause
