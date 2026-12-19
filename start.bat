@echo off
REM One-command local launcher for Sovereign Romanian AI Reader (Windows).
REM Safe for Airplane Mode once venv and Piper model are present.

setlocal
cd /d "%~dp0"

if "%PIPER_VOICE%"=="" set PIPER_VOICE=liana-medium
if "%HOST%"=="" set HOST=127.0.0.1
if "%PORT%"=="" set PORT=8000

if not exist "venv\Scripts\python.exe" (
    echo [1/3] Creating Python virtual environment in .\venv ...
    python -m venv venv
)

venv\Scripts\python.exe -c "import fastapi, uvicorn, piper_tts, httpx" >nul 2>&1
if errorlevel 1 (
    echo [2/3] Installing backend dependencies...
    venv\Scripts\pip.exe install --upgrade pip
    venv\Scripts\pip.exe install -r backend\requirements.txt
) else (
    echo [2/3] Backend dependencies already installed ^(offline-ready^).
)

if not exist "backend\models\*.onnx" (
    echo [3/3] Downloading Romanian Piper TTS voice ^(%PIPER_VOICE%^)...
    venv\Scripts\python.exe -m backend.tts_engine %PIPER_VOICE%
) else (
    echo [3/3] Local Romanian Piper voice found in backend\models\ ^(offline-ready^).
)

echo.
echo Starting Sovereign Romanian AI Reader backend at http://%HOST%:%PORT%
echo Tip: For Q^&A / Vision, keep LM Studio ^(localhost:1234^) or Ollama ^(localhost:11434^) running.
echo.

venv\Scripts\uvicorn.exe backend.main:app --host %HOST% --port %PORT%
