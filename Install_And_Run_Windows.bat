@echo off
title ANURAG VISUALS AI YT STUDIO — First-Time Setup & Launch
cd /d "%~dp0"
echo ============================================================
echo   ANURAG VISUALS AI YT STUDIO - Portable Setup ^& Launcher
echo ============================================================
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js 22+ is required. Download from https://nodejs.org/
  pause
  exit /b 1
)
if not exist "node_modules" (
  echo Installing Node.js dependencies...
  call npm ci --omit=dev
  if errorlevel 1 (
    call npm install --omit=dev
  )
)
if not exist ".env" (
  copy ".env.example" ".env" >nul
  echo Created .env from .env.example
)
where python >nul 2>nul
if not errorlevel 1 (
  python -c "import edge_tts, numpy, PIL" >nul 2>nul
  if errorlevel 1 (
    echo Installing Python audio/TTS packages ^(edge-tts, pillow, numpy^)...
    python -m pip install --quiet edge-tts pillow numpy
  )
)
echo Starting ANURAG VISUALS AI YT STUDIO...
start "" http://127.0.0.1:4200
node backend/server.js
