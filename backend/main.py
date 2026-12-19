"""FastAPI backend for Sovereign Romanian AI Reader (100% local & offline)."""

from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field

from backend.nlp_bridge import get_nlp_status, prepare_chunks
from backend.tts_engine import tts_engine

app = FastAPI(
    title="Sovereign Romanian AI Reader API",
    version="0.1.0",
    description="Local offline Romanian normalizer, Piper TTS, and Gemma 4 Q&A server.",
)

# Allow Chrome Extension (chrome-extension://...) and local HTML pages to call localhost:8000.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


class PrepareRequest(BaseModel):
    """Input payload for POST /api/prepare."""

    text: str = Field(..., description="Raw text extracted from web page or PDF.")
    filter_bad_words: bool = Field(
        default=True, description="Whether to mask/filter profanity."
    )


class SpeakRequest(BaseModel):
    """Input payload for POST /api/speak."""

    text: str = Field(..., description="One normalized Romanian sentence chunk.")
    speed: float = Field(default=1.0, ge=0.5, le=2.0, description="Playback speed.")
    voice: str | None = Field(
        default=None, description="Optional voice name (liana-medium, mihai-medium)."
    )


@app.get("/api/health")
def health_check() -> dict[str, Any]:
    """Quick readiness check for the extension and startup scripts."""
    return {
        "status": "ok",
        "offline_mode": True,
        "services": {
            "nlp": get_nlp_status(),
            "tts": tts_engine.status(),
            "qa": "not_connected",
            "stt": "not_connected",
        },
    }


@app.post("/api/prepare")
def prepare_text(payload: PrepareRequest) -> dict[str, Any]:
    """Split text into sentence chunks and apply Romanian normalization."""
    if not payload.text.strip():
        raise HTTPException(status_code=400, detail="Field 'text' must not be empty.")

    chunks = prepare_chunks(
        raw_text=payload.text,
        filter_bad_words=payload.filter_bad_words,
    )
    return {"chunks": chunks}


@app.post("/api/speak")
def speak_text(payload: SpeakRequest) -> Response:
    """Synthesize one normalized sentence chunk into audio/wav using local Piper TTS."""
    if not payload.text.strip():
        raise HTTPException(status_code=400, detail="Field 'text' must not be empty.")

    try:
        wav_bytes, cache_hit = tts_engine.synthesize(
            text=payload.text,
            speed=payload.speed,
            voice_name=payload.voice,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return Response(
        content=wav_bytes,
        media_type="audio/wav",
        headers={"X-Audio-Cache": "HIT" if cache_hit else "MISS"},
    )
