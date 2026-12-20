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

LOCAL_WHISPER = Path(__file__).resolve().parent / "models" / "whisper-small"
DEFAULT_STT_MODEL = os.getenv("STT_MODEL") or (
    str(LOCAL_WHISPER) if (LOCAL_WHISPER / "model.bin").is_file() else "small"
)
DEFAULT_STT_LANGUAGE = os.getenv("STT_LANGUAGE", "ro")
SAMPLE_RATE = 16000
# Cap decoded voice questions to 2 minutes so compressed uploads cannot exhaust RAM/CPU.
MAX_AUDIO_SECONDS = 120
ALLOWED_AUDIO_EXTENSIONS = frozenset({".wav", ".webm", ".ogg", ".mp3", ".m4a", ".flac"})

# Short Moldovan/Romanian domain prompt improves diacritics and names without slowing Whisper.
RO_INITIAL_PROMPT = (
    "Întrebare în limba română despre un document din Chișinău, Republica Moldova: "
    "rezumă, articolul, capitolul, explică, legis.md."
)


def _safe_audio_suffix(filename: str) -> str:
    """Allow only known audio file extensions so untrusted filenames stay sanitized."""
    ext = Path(filename).suffix.lower()
    return ext if ext in ALLOWED_AUDIO_EXTENSIONS else ".wav"


def _normalize_language(language: str | None) -> str | None:
    """Map 'auto' to None for auto-detection; fall back to default language when blank."""
    if not language or not language.strip():
        return DEFAULT_STT_LANGUAGE
    cleaned = language.strip().lower()
    return None if cleaned == "auto" else cleaned


def _decode_audio_16k(audio_bytes: bytes, max_seconds: int = MAX_AUDIO_SECONDS) -> Any:
    """Decode audio bytes in memory to 16 kHz mono float32 (PyAV <19 & >=19 safe, bounded)."""
    import av
    import numpy as np

    max_samples = SAMPLE_RATE * max_seconds
    resampler = av.audio.resampler.AudioResampler(
        format="s16", layout="mono", rate=SAMPLE_RATE
    )
    chunks: list[Any] = []
    total_samples = 0

    def _append_resampled(resampled_frames: list[Any]) -> None:
        nonlocal total_samples
        for resampled in resampled_frames:
            pcm = resampled.to_ndarray().reshape(-1)
            total_samples += len(pcm)
            if total_samples > max_samples:
                raise ValueError(
                    f"Uploaded audio exceeds the {max_seconds}-second limit."
                )
            chunks.append(pcm)

    try:
        # Decode directly from BytesIO (no temp files on disk, no PyAV >=19 metadata_errors bug).
        with av.open(io.BytesIO(audio_bytes), mode="r") as container:
            for frame in container.decode(audio=0):
                _append_resampled(resampler.resample(frame))
        # Flush buffered tail samples so the final syllables are not clipped.
        _append_resampled(resampler.resample(None))
    except ValueError as exc:
        # Preserve our own limit error; sanitize PyAV ValueError subclasses (e.g. InvalidDataError).
        if type(exc) is not ValueError:
            raise ValueError(
                "Could not decode uploaded audio: invalid or unsupported format."
            ) from exc
        raise
    except Exception as exc:
        raise ValueError(
            "Could not decode uploaded audio: invalid or unsupported format."
        ) from exc
    finally:
        del resampler

    if not chunks:
        raise ValueError("Uploaded audio contains no audible frames.")
    return np.concatenate(chunks).astype(np.float32) / 32768.0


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
        return f"ready ({Path(self.model_size).name}, {state})"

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

    def _run_model(self, model: Any, audio_pcm: Any, lang: str | None) -> tuple[Any, Any]:
        """Run Whisper with Romanian domain prompt and anti-hallucination settings."""
        options: dict[str, Any] = {
            "language": lang,
            "vad_filter": True,
            # Prevent repetition/hallucination loops on short voice questions.
            "condition_on_previous_text": False,
        }
        if lang == "ro":
            options["initial_prompt"] = RO_INITIAL_PROMPT
        return model.transcribe(audio_pcm, **options)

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

        with self._lock:
            model = self._get_model()
            audio_pcm = _decode_audio_16k(audio_bytes)
            segments, info = self._run_model(model, audio_pcm, lang)
            text = " ".join(seg.text.strip() for seg in segments).strip()

        latency_ms = int((time.perf_counter() - started) * 1000)
        detected_lang = getattr(info, "language", lang or "ro")
        return {
            "text": text,
            "language": detected_lang,
            "latency_ms": latency_ms,
            "model": f"faster-whisper:{Path(self.model_size).name}",
        }


stt_engine = WhisperSTTEngine()
