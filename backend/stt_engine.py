"""Optional local Speech-to-Text engine using faster-whisper (Phase 2 bonus).

Uses lazy import so Core MVP (NLP + Piper TTS + Gemma 4) runs without installing
faster-whisper unless voice questions are enabled.
"""

from __future__ import annotations

import importlib.util
import io
import os
from pathlib import Path
import threading
import time
from typing import Any

DEFAULT_STT_MODEL = os.getenv("STT_MODEL", "small")
DEFAULT_STT_LANGUAGE = os.getenv("STT_LANGUAGE", "ro")
ALLOWED_AUDIO_EXTENSIONS = frozenset({".wav", ".webm", ".ogg", ".mp3", ".m4a", ".flac"})


def _safe_audio_suffix(filename: str) -> str:
    """Allow only known audio file extensions so user filenames cannot break temp files."""
    ext = Path(filename).suffix.lower()
    return ext if ext in ALLOWED_AUDIO_EXTENSIONS else ".wav"


def _normalize_language(language: str | None) -> str | None:
    """Convert blank or 'auto' language strings to None for Whisper auto-detection."""
    if not language:
        return None
    cleaned = language.strip().lower()
    return None if cleaned in ("", "auto") else cleaned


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

            # Strictly offline by default so /api/transcribe never triggers HuggingFace downloads.
            allow_download = os.getenv("STT_ALLOW_DOWNLOAD") == "1"
            try:
                self._model = WhisperModel(
                    self.model_size,
                    device="cpu",
                    compute_type="int8",
                    local_files_only=True,
                )
            except Exception as local_exc:
                if not allow_download:
                    raise RuntimeError(
                        f"Whisper model '{self.model_size}' is not cached locally. "
                        "Pre-download it once while online (or set STT_ALLOW_DOWNLOAD=1)."
                    ) from local_exc
                try:
                    self._model = WhisperModel(
                        self.model_size,
                        device="cpu",
                        compute_type="int8",
                    )
                except Exception as exc:
                    raise RuntimeError(
                        f"Whisper model '{self.model_size}' could not be downloaded."
                    ) from exc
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

        _safe_audio_suffix(filename)
        lang = _normalize_language(language)
        started = time.perf_counter()

        audio_stream = io.BytesIO(audio_bytes)
        with self._lock:
            model = self._get_model()
            try:
                segments, info = model.transcribe(
                    audio_stream,
                    language=lang,
                    vad_filter=True,
                )
                text = " ".join(seg.text.strip() for seg in segments).strip()
            except (ImportError, ValueError, RuntimeError, MemoryError):
                raise
            except (OSError, EOFError) as exc:
                raise ValueError(f"Could not decode uploaded audio: {exc}") from exc
            except Exception as exc:
                if type(exc).__module__.startswith("av"):
                    raise ValueError(f"Could not decode uploaded audio: {exc}") from exc
                raise

        latency_ms = int((time.perf_counter() - started) * 1000)
        detected_lang = getattr(info, "language", lang or "ro")
        return {
            "text": text,
            "language": detected_lang,
            "latency_ms": latency_ms,
            "model": f"faster-whisper:{self.model_size}",
        }


stt_engine = WhisperSTTEngine()
