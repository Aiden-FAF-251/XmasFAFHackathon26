"""Optional local Speech-to-Text engine using faster-whisper (Phase 2 bonus).

Uses lazy import so Core MVP (NLP + Piper TTS + Gemma 4) runs without installing
faster-whisper unless voice questions are enabled.
"""

from __future__ import annotations

import importlib.util
import os
from pathlib import Path
import tempfile
import threading
import time
from typing import Any

DEFAULT_STT_MODEL = os.getenv("STT_MODEL", "small")
DEFAULT_STT_LANGUAGE = os.getenv("STT_LANGUAGE", "ro")


class WhisperSTTEngine:
    """Lazy-loading local faster-whisper wrapper (CPU int8, 100% offline)."""

    def __init__(self) -> None:
        self.model_size = DEFAULT_STT_MODEL
        self._model: Any = None
        self._lock = threading.Lock()

    def is_installed(self) -> bool:
        """Check whether faster-whisper is installed without importing heavy libs."""
        return importlib.util.find_spec("faster_whisper") is not None

    def status(self) -> str:
        """Report STT availability for GET /api/health."""
        if not self.is_installed():
            return "optional_not_installed (pip install -r backend/requirements-stt.txt)"
        state = "loaded" if self._model is not None else "installed"
        return f"ready ({self.model_size}, {state})"

    def _get_model(self) -> Any:
        """Load faster-whisper model once on CPU with int8 quantization."""
        if not self.is_installed():
            raise ImportError(
                "Optional STT package 'faster-whisper' is not installed. "
                "Install it with: pip install -r backend/requirements-stt.txt"
            )
        if self._model is None:
            from faster_whisper import WhisperModel

            self._model = WhisperModel(
                self.model_size,
                device="cpu",
                compute_type="int8",
            )
        return self._model

    def transcribe(
        self,
        audio_bytes: bytes,
        filename: str = "audio.wav",
        language: str | None = DEFAULT_STT_LANGUAGE,
    ) -> dict[str, Any]:
        """Transcribe uploaded audio bytes locally into Romanian text."""
        if not audio_bytes:
            raise ValueError("Uploaded audio file is empty.")

        suffix = Path(filename).suffix or ".wav"
        started = time.perf_counter()

        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp.write(audio_bytes)
            tmp_path = Path(tmp.name)

        try:
            with self._lock:
                model = self._get_model()
                segments, info = model.transcribe(
                    str(tmp_path),
                    language=language or None,
                    vad_filter=True,
                )
                text = " ".join(seg.text.strip() for seg in segments).strip()
        finally:
            tmp_path.unlink(missing_ok=True)

        latency_ms = int((time.perf_counter() - started) * 1000)
        detected_lang = getattr(info, "language", language or "ro")
        return {
            "text": text,
            "language": detected_lang,
            "latency_ms": latency_ms,
            "model": f"faster-whisper:{self.model_size}",
        }


stt_engine = WhisperSTTEngine()
