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
export OLLAMA_KEEP_ALIVE="${OLLAMA_KEEP_ALIVE:--1}"

if [ ! -x "venv/bin/python" ]; then
  echo "[1/4] Creating Python virtual environment in ./venv ..."
  "$PYTHON_BIN" -m venv venv
fi

# Install dependencies only if core packages are missing (keeps Airplane Mode working).
# Support both newer 'python_multipart'/'piper_tts' and older 'multipart'/'piper' module names.
if ! ./venv/bin/python -c "import fastapi, uvicorn, httpx
try:
    import python_multipart
except ImportError:
    import multipart
try:
    import piper_tts
except ImportError:
    import piper
" 2>/dev/null; then
  echo "[2/4] Installing backend dependencies..."
  ./venv/bin/pip install --upgrade pip >/dev/null 2>&1 || true
  ./venv/bin/pip install -r backend/requirements.txt
else
  echo "[2/4] Backend dependencies already installed (offline-ready)."
fi

if ! ./venv/bin/python -c "from importlib.util import find_spec; import sys; sys.exit(not all(map(find_spec, ('sklearn', 'num2words', 'psutil'))))"; then
  echo "[3/4] Installing NLP dependencies..."
  ./venv/bin/pip install -r nlp/requirements.txt
else
  echo "[3/4] NLP dependencies already installed (offline-ready)."
fi

# Verify both .onnx and .onnx.json exist via runtime helper before skipping download.
if ! ./venv/bin/python -c "import sys; from backend.tts_engine import find_local_model; sys.exit(0 if find_local_model() else 1)" 2>/dev/null; then
  echo "[4/4] Downloading Romanian Piper TTS voice ($VOICE_NAME)..."
  ./venv/bin/python -m backend.tts_engine "$VOICE_NAME"
else
  echo "[4/4] Local Romanian Piper voice found in backend/models/ (offline-ready)."
fi

echo ""
echo "Starting Sovereign Romanian AI Reader backend at http://${HOST}:${PORT}"
echo "Tip: Keep LM Studio (127.0.0.1:1234) or Ollama (127.0.0.1:11434) running for Q&A / Vision."
echo "Pre-warm before stage: curl -X POST http://${HOST}:${PORT}/api/prewarm"
echo ""

exec ./venv/bin/uvicorn backend.main:app --host "$HOST" --port "$PORT"
