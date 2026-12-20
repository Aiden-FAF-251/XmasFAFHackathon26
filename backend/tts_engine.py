"""Local offline Piper TTS wrapper with SHA-256 audio caching."""

from __future__ import annotations

from collections import OrderedDict
import hashlib
import io
import os
from pathlib import Path
import threading
import wave

import httpx

try:
    from piper_tts.config import SynthesisConfig
    from piper_tts.voice import PiperVoice
except ImportError:  # Support older piper-tts (<1.9) package name or optional install in tests
    try:
        from piper.voice import PiperVoice
    except ImportError:
        PiperVoice = None  # type: ignore[assignment]
    try:
        from piper.config import SynthesisConfig
    except ImportError:
        SynthesisConfig = None  # type: ignore[assignment]

MODELS_DIR = Path(os.getenv("READER_MODELS", Path(__file__).resolve().parent / "models"))
DEFAULT_VOICE = os.getenv("PIPER_VOICE") or "mihai-medium"
MAX_CACHE_ITEMS = 256
# Cap total WAV cache RAM to ~50 MB so an 8 GB laptop stays responsive alongside Gemma 4.
MAX_CACHE_BYTES = 50 * 1024 * 1024

# Verified open-source Romanian Piper voices (downloaded once during setup, 100% offline after).
VOICE_CATALOG: dict[str, dict[str, str]] = {
    "liana-medium": {
        "filename": "ro_RO-liana-medium.onnx",
        "model_url": (
            "https://huggingface.co/eduardem/piper-liana-romanian/resolve/main/"
            "voices/liana-medium/ro_RO-liana-medium.onnx"
        ),
        "config_url": (
            "https://huggingface.co/eduardem/piper-liana-romanian/resolve/main/"
            "voices/liana-medium/ro_RO-liana-medium.onnx.json"
        ),
    },
    "liana-high": {
        "filename": "ro_RO-liana-high.onnx",
        "model_url": (
            "https://huggingface.co/eduardem/piper-liana-romanian/resolve/main/"
            "voices/liana-high/ro_RO-liana-high.onnx"
        ),
        "config_url": (
            "https://huggingface.co/eduardem/piper-liana-romanian/resolve/main/"
            "voices/liana-high/ro_RO-liana-high.onnx.json"
        ),
    },
    "mihai-medium": {
        "filename": "ro_RO-mihai-medium.onnx",
        "model_url": (
            "https://huggingface.co/rhasspy/piper-voices/resolve/main/"
            "ro/ro_RO/mihai/medium/ro_RO-mihai-medium.onnx"
        ),
        "config_url": (
            "https://huggingface.co/rhasspy/piper-voices/resolve/main/"
            "ro/ro_RO/mihai/medium/ro_RO-mihai-medium.onnx.json"
        ),
    },
}


def _download_file(url: str, target_path: Path) -> None:
    """Stream-download a model file to disk safely using a temporary file."""
    target_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target_path.with_suffix(target_path.suffix + ".tmp")
    try:
        with httpx.stream("GET", url, follow_redirects=True, timeout=120.0) as resp:
            resp.raise_for_status()
            with tmp_path.open("wb") as f:
                for chunk in resp.iter_bytes(chunk_size=1024 * 256):
                    f.write(chunk)
        tmp_path.replace(target_path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def ensure_voice_downloaded(voice_name: str = DEFAULT_VOICE) -> Path:
    """Ensure the requested Romanian Piper voice exists in backend/models/."""
    if voice_name not in VOICE_CATALOG:
        raise ValueError(f"Unknown voice '{voice_name}'. Choose from: {list(VOICE_CATALOG)}")

    info = VOICE_CATALOG[voice_name]
    model_path = MODELS_DIR / info["filename"]
    config_path = Path(f"{model_path}.json")

    if not model_path.exists():
        _download_file(info["model_url"], model_path)
    if not config_path.exists():
        _download_file(info["config_url"], config_path)
    return model_path


def find_local_model(voice_name: str | None = None) -> tuple[str, Path] | None:
    """Locate an already-downloaded local ONNX model + JSON config (no internet required)."""
    if voice_name is None:
        custom_path = os.getenv("PIPER_MODEL_PATH")
        if custom_path:
            custom = Path(custom_path)
            if custom.exists() and Path(f"{custom}.json").exists():
                return custom.stem, custom

    if voice_name is not None and voice_name not in VOICE_CATALOG:
        raise ValueError(f"Unknown voice '{voice_name}'. Choose from: {list(VOICE_CATALOG)}")

    preferred = voice_name or DEFAULT_VOICE
    order = [preferred, "mihai-medium", "liana-medium", "liana-high"]
    for name in dict.fromkeys(order):
        info = VOICE_CATALOG.get(name)
        if not info:
            continue
        candidate = MODELS_DIR / info["filename"]
        if candidate.exists() and Path(f"{candidate}.json").exists():
            return name, candidate
    return None


def has_chosen_voice() -> bool:
    """Tell the start scripts whether to download. Another voice being there is not enough."""
    found = find_local_model()
    if found is None:
        return False
    return found[0] == DEFAULT_VOICE or bool(os.getenv("PIPER_MODEL_PATH"))


class PiperTTSEngine:
    """Lazy-loading local Piper TTS engine with bounded in-memory WAV cache."""

    def __init__(self) -> None:
        self._voices: dict[str, PiperVoice] = {}
        self._voice_locks: dict[str, threading.Lock] = {}
        self._cache: OrderedDict[str, bytes] = OrderedDict()
        self._cache_bytes = 0
        self._lock = threading.Lock()

    def status(self) -> str:
        """Return readiness status for /api/health without triggering downloads."""
        found = find_local_model()
        if found is None:
            return "missing_model (run ./start.sh or python -m backend.tts_engine)"
        return f"ready ({found[0]})"

    def preload(self) -> str | None:
        """Load the default local voice into RAM at startup so first /api/speak is instant."""
        with self._lock:
            if find_local_model() is None:
                return None
            resolved_name, _ = self._get_voice()
            return resolved_name

    def _get_voice(self, voice_name: str | None = None) -> tuple[str, PiperVoice]:
        """Load the ONNX voice once and keep it warm in RAM."""
        if PiperVoice is None:
            raise RuntimeError(
                "Package 'piper-tts' is not installed. Run: pip install -r backend/requirements.txt"
            )
        found = find_local_model(voice_name)
        if found is None:
            raise FileNotFoundError(
                "No Romanian Piper model found in backend/models/. "
                "Run: python -m backend.tts_engine"
            )
        resolved_name, model_path = found
        if resolved_name not in self._voices:
            self._voices[resolved_name] = PiperVoice.load(model_path)
        if resolved_name not in self._voice_locks:
            self._voice_locks[resolved_name] = threading.Lock()
        return resolved_name, self._voices[resolved_name]

    def _make_cache_key(self, text: str, voice_name: str, speed: float) -> str:
        raw = f"{voice_name}|{speed:.2f}|{text.strip()}"
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()

    def _store_in_cache(self, cache_key: str, wav_bytes: bytes) -> None:
        """Insert WAV audio into LRU cache while respecting item count and RAM limits."""
        if len(wav_bytes) > MAX_CACHE_BYTES:
            return
        if cache_key in self._cache:
            self._cache_bytes -= len(self._cache.pop(cache_key))
        self._cache[cache_key] = wav_bytes
        self._cache_bytes += len(wav_bytes)
        while len(self._cache) > MAX_CACHE_ITEMS or self._cache_bytes > MAX_CACHE_BYTES:
            _, evicted = self._cache.popitem(last=False)
            self._cache_bytes -= len(evicted)

    def synthesize(
        self, text: str, speed: float = 1.0, voice_name: str | None = None
    ) -> tuple[bytes, bool, str]:
        """Synthesize Romanian text into WAV bytes. Returns (wav_bytes, cache_hit, voice_used)."""
        cleaned = text.strip()
        if not cleaned:
            raise ValueError("Cannot synthesize empty text.")

        clamped_speed = max(0.5, min(2.0, speed))
        with self._lock:
            resolved_name, voice = self._get_voice(voice_name)
            voice_lock = self._voice_locks[resolved_name]
            cache_key = self._make_cache_key(cleaned, resolved_name, clamped_speed)

            if cache_key in self._cache:
                self._cache.move_to_end(cache_key)
                return self._cache[cache_key], True, resolved_name

        # Serialize synthesis per voice without holding the global cache lock.
        with voice_lock:
            with self._lock:
                if cache_key in self._cache:
                    self._cache.move_to_end(cache_key)
                    return self._cache[cache_key], True, resolved_name

            # Higher speed means shorter phoneme duration (length_scale = 1 / speed).
            length_scale = 1.0 / clamped_speed
            buffer = io.BytesIO()
            with wave.open(buffer, "wb") as wav_file:
                if SynthesisConfig is not None and hasattr(voice, "synthesize_wav"):
                    syn_config = SynthesisConfig(length_scale=length_scale)
                    voice.synthesize_wav(cleaned, wav_file, syn_config=syn_config)
                else:
                    voice.synthesize(cleaned, wav_file, length_scale=length_scale)
            wav_bytes = buffer.getvalue()

        with self._lock:
            self._store_in_cache(cache_key, wav_bytes)
        return wav_bytes, False, resolved_name


tts_engine = PiperTTSEngine()


if __name__ == "__main__":
    # Allow downloading voices directly: python -m backend.tts_engine [voice_name]
    import sys

    selected = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_VOICE
    try:
        path = ensure_voice_downloaded(selected)
    except Exception as exc:
        other = find_local_model()
        if other is None:
            raise
        # Without internet, a voice that is already here is better than no voice.
        print(f"Failed to download '{selected}' ({exc}); using the local voice '{other[0]}' instead.")
        sys.exit(0)
    print(f"Downloaded Piper voice '{selected}' to {path}")
