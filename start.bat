@echo off
REM One-command local launcher for Sovereign Romanian AI Reader (Windows).
REM Safe for Airplane Mode once venv and Piper model are present.

setlocal
cd /d "%~dp0"

if "%PIPER_VOICE%"=="" set PIPER_VOICE=liana-medium
if "%HOST%"=="" set HOST=127.0.0.1
if "%PORT%"=="" set PORT=8000
if "%OLLAMA_KEEP_ALIVE%"=="" set OLLAMA_KEEP_ALIVE=-1

if not exist "venv\Scripts\python.exe" (
    echo [1/3] Creating Python virtual environment in .\venv ...
    python -m venv venv
    if errorlevel 1 exit /b 1
)

REM Support both newer 'python_multipart'/'piper_tts' and older 'multipart'/'piper' module names.
venv\Scripts\python.exe -c "import fastapi, uvicorn, httpx
try:
    import python_multipart
except ImportError:
    import multipart
try:
    import piper_tts
except ImportError:
    import piper
" >nul 2>&1
if errorlevel 1 (
    echo [2/3] Installing backend dependencies...
    venv\Scripts\pip.exe install --upgrade pip >nul 2>&1
    venv\Scripts\pip.exe install -r backend\requirements.txt
    if errorlevel 1 exit /b 1
) else (
    echo [2/3] Backend dependencies already installed ^(offline-ready^).
)

REM Verify both .onnx and .onnx.json exist via runtime helper before skipping download.
venv\Scripts\python.exe -c "import sys; from backend.tts_engine import find_local_model; sys.exit(0 if find_local_model() else 1)" >nul 2>&1
if errorlevel 1 (
    echo [3/3] Downloading Romanian Piper TTS voice ^(%PIPER_VOICE%^)...
    venv\Scripts\python.exe -m backend.tts_engine "%PIPER_VOICE%"
    if errorlevel 1 exit /b 1
) else (
    echo [3/3] Local Romanian Piper voice found in backend\models\ ^(offline-ready^).
)

echo.
echo Starting Sovereign Romanian AI Reader backend at http://%HOST%:%PORT%
echo Tip: Keep LM Studio ^(127.0.0.1:1234^) or Ollama ^(127.0.0.1:11434^) running for Q^&A / Vision.
echo Pre-warm before stage: curl -X POST http://%HOST%:%PORT%/api/prewarm
echo.

venv\Scripts\uvicorn.exe backend.main:app --host "%HOST%" --port "%PORT%"
