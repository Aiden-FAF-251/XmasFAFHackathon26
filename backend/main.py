"""FastAPI backend for Sovereign Romanian AI Reader (100% local & offline)."""

from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field

from backend.nlp_bridge import get_nlp_status, prepare_chunks
from backend.qa_engine import qa_engine
from backend.stt_engine import stt_engine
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


class AskRequest(BaseModel):
    """Input payload for POST /api/ask (Q&A, Summarize, and optional Vision)."""

    page_text: str = Field(default="", description="Extracted text of current page or PDF.")
    question: str = Field(..., description="User question or summarization prompt.")
    image_base64: str | None = Field(
        default=None, description="Optional base64 or data:image URL for Gemma 4 Vision."
    )
    image_url: str | None = Field(
        default=None, description="Optional alias for image_base64 (data:image/...;base64,...)."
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
            "qa": qa_engine.status(),
            "stt": stt_engine.status(),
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


@app.post("/api/ask")
def ask_question(payload: AskRequest) -> dict[str, Any]:
    """Answer questions, summarize a page, or describe an image via local Gemma 4."""
    image_input = payload.image_base64 or payload.image_url
    if not payload.question.strip():
        raise HTTPException(status_code=400, detail="Field 'question' must not be empty.")
    if not payload.page_text.strip() and not image_input:
        raise HTTPException(
            status_code=400,
            detail="Provide 'page_text' or 'image_base64'/'image_url' for context.",
        )

    try:
        return qa_engine.ask(
            page_text=payload.page_text,
            question=payload.question,
            image_input=image_input,
        )
    except ConnectionError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/prewarm")
def prewarm_llm() -> dict[str, Any]:
    """Keep Gemma 4 warm in RAM before live demo so first Q&A response is fast."""
    try:
        return qa_engine.prewarm()
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Ollama pre-warm failed: {exc}") from exc


@app.post("/api/transcribe")
async def transcribe_audio(
    file: UploadFile = File(..., description="Audio recording (wav, webm, ogg, mp3)."),
    language: str = Form(default="ro", description="Spoken language code (default: ro)."),
) -> dict[str, Any]:
    """Optional Phase 2 bonus: transcribe a voice question locally via faster-whisper."""
    audio_bytes = await file.read()
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="Uploaded audio file is empty.")

    try:
        return stt_engine.transcribe(
            audio_bytes=audio_bytes,
            filename=file.filename or "audio.wav",
            language=language,
        )
    except ImportError as exc:
        raise HTTPException(status_code=501, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
