"""FastAPI backend for Sovereign Romanian AI Reader (100% local & offline)."""

from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from backend.nlp_bridge import get_nlp_status, prepare_chunks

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


@app.get("/api/health")
def health_check() -> dict[str, Any]:
    """Quick readiness check for the extension and startup scripts."""
    return {
        "status": "ok",
        "offline_mode": True,
        "services": {
            "nlp": get_nlp_status(),
            "tts": "not_connected",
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
