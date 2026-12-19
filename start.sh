#!/usr/bin/env bash
# One-command local launcher for Sovereign Romanian AI Reader (macOS / Linux).
# Safe for Airplane Mode: skips network downloads once venv + Piper model are present.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

PYTHON_BIN="${PYTHON_BIN:-python3}"
VOICE_NAME="${PIPER_VOICE:-liana-medium}"
HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-8000}"

if [ ! -d "venv" ]; then
  echo "[1/3] Creating Python virtual environment in ./venv ..."
  "$PYTHON_BIN" -m venv venv
fi

# Install dependencies only if fastapi or piper_tts is missing (keeps Airplane Mode working).
if ! ./venv/bin/python -c "import fastapi, uvicorn, piper_tts, httpx" 2>/dev/null; then
  echo "[2/3] Installing backend dependencies..."
  ./venv/bin/pip install --upgrade pip
  ./venv/bin/pip install -r backend/requirements.txt
else
  echo "[2/3] Backend dependencies already installed (offline-ready)."
fi

# Download Romanian Piper voice only if no local ONNX model exists yet.
if [ -z "$(find backend/models -maxdepth 1 -name '*.onnx' 2>/dev/null)" ]; then
  echo "[3/3] Downloading Romanian Piper TTS voice ($VOICE_NAME)..."
  ./venv/bin/python -m backend.tts_engine "$VOICE_NAME"
else
  echo "[3/3] Local Romanian Piper voice found in backend/models/ (offline-ready)."
fi

echo ""
echo "Starting Sovereign Romanian AI Reader backend at http://${HOST}:${PORT}"
echo "Tip: For Q&A / Vision, keep LM Studio (localhost:1234) or Ollama (localhost:11434) running."
echo ""

exec ./venv/bin/uvicorn backend.main:app --host "$HOST" --port "$PORT"
