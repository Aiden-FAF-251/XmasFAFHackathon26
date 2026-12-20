"""FastAPI backend for Sovereign Romanian AI Reader (100% local & offline)."""

from contextlib import asynccontextmanager
import logging
import os
import re
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from backend.article_filter import filter_article_blocks
from backend.nlp_bridge import get_nlp_status, prepare_chunks, warmup_nlp
from backend.qa_engine import qa_engine
from backend.stt_engine import stt_engine
from backend.tts_engine import tts_engine

logger = logging.getLogger(__name__)

MAX_AUDIO_BYTES = 25 * 1024 * 1024
MAX_BODY_BYTES = 26 * 1024 * 1024
# Restrict CORS to browser extensions and localhost so untrusted websites cannot call our local API.
LOCAL_ORIGIN_REGEX = (
    r"^(chrome-extension://[a-z0-9-]+|moz-extension://[a-z0-9-]+|"
    r"https?://(localhost|127\.0\.0\.1)(:\d+)?)$"
)
_LOCAL_ORIGIN_PATTERN = re.compile(LOCAL_ORIGIN_REGEX)
EXTENSION_ORIGIN = os.getenv("EXTENSION_ORIGIN", "").strip()
EXTRA_CORS_ORIGINS = [
    origin.strip()
    for origin in os.getenv("CORS_ALLOW_ORIGINS", "").split(",")
    if origin.strip()
]
if EXTENSION_ORIGIN and EXTENSION_ORIGIN not in EXTRA_CORS_ORIGINS:
    EXTRA_CORS_ORIGINS.append(EXTENSION_ORIGIN)


class _PayloadTooLargeError(Exception):
    """Internal signal raised when a streamed request body exceeds MAX_BODY_BYTES."""


def _is_allowed_origin(origin: str) -> bool:
    return origin in EXTRA_CORS_ORIGINS or bool(_LOCAL_ORIGIN_PATTERN.fullmatch(origin))


class RequestGuardMiddleware:
    """Reject untrusted cross-site Origins (CSRF) and cap request body size before parsing."""

    def __init__(self, asgi_app: Any) -> None:
        self.app = asgi_app

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = dict(scope.get("headers") or [])
        raw_origin = headers.get(b"origin")
        if raw_origin is not None:
            origin = raw_origin.decode("latin-1").strip()
            if not _is_allowed_origin(origin):
                resp = JSONResponse({"detail": "Origin not allowed."}, status_code=403)
                await resp(scope, receive, send)
                return

        raw_length = headers.get(b"content-length")
        if raw_length is not None:
            try:
                content_length = int(raw_length.decode("latin-1").strip())
            except ValueError:
                resp = JSONResponse({"detail": "Invalid Content-Length header."}, status_code=400)
                await resp(scope, receive, send)
                return
            if content_length > MAX_BODY_BYTES:
                resp = JSONResponse(
                    {"detail": "Request body exceeds the 26 MB limit."},
                    status_code=413,
                )
                await resp(scope, receive, send)
                return

        received_bytes = 0
        response_started = False

        async def limited_receive() -> dict[str, Any]:
            nonlocal received_bytes
            message = await receive()
            if message["type"] == "http.request":
                received_bytes += len(message.get("body", b""))
                if received_bytes > MAX_BODY_BYTES:
                    raise _PayloadTooLargeError()
            return message

        async def tracked_send(message: dict[str, Any]) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, tracked_send)
        except _PayloadTooLargeError:
            if not response_started:
                resp = JSONResponse(
                    {"detail": "Request body exceeds the 26 MB limit."},
                    status_code=413,
                )
                await resp(scope, receive, send)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Load the Piper voice and the NLP classifiers on startup, so the first calls are fast."""
    try:
        await run_in_threadpool(tts_engine.preload)
    except Exception as exc:
        logger.warning("Skipping Piper voice preload on startup: %s", exc)
    await run_in_threadpool(warmup_nlp)  # logs its own problems instead of raising
    yield


app = FastAPI(
    title="Sovereign Romanian AI Reader API",
    version="0.1.0",
    description="Local offline Romanian normalizer, Piper TTS, and Gemma 4 Q&A server.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=EXTRA_CORS_ORIGINS,
    allow_origin_regex=LOCAL_ORIGIN_REGEX,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
    # Expose custom headers so popup.js can inspect cache hits and active voice.
    expose_headers=["X-Audio-Cache", "X-Voice-Used"],
)
# Added last so it runs outermost: blocks CSRF Origins and oversized bodies before parsing.
app.add_middleware(RequestGuardMiddleware)


class PrepareRequest(BaseModel):
    """Input payload for POST /api/prepare."""

    text: str = Field(
        ...,
        max_length=500_000,
        description="Raw text extracted from web page or PDF.",
    )
    filter_bad_words: bool = Field(
        default=True, description="Whether to mask/filter profanity."
    )


class SpeakRequest(BaseModel):
    """Input payload for POST /api/speak."""

    text: str = Field(
        ...,
        max_length=5_000,
        description="One normalized Romanian sentence chunk.",
    )
    speed: float = Field(default=1.0, ge=0.5, le=2.0, description="Playback speed.")
    voice: str | None = Field(
        default=None, description="Optional voice name (mihai-medium, liana-medium)."
    )


class AskRequest(BaseModel):
    """Input payload for POST /api/ask (Q&A, Summarize, and optional Vision)."""

    page_text: str = Field(
        default="",
        max_length=500_000,
        description="Extracted text of current page or PDF.",
    )
    question: str = Field(
        ...,
        max_length=4_000,
        description="User question or summarization prompt.",
    )
    image_base64: str | None = Field(
        default=None,
        max_length=15_000_000,
        description="Optional base64 or data:image URL for Gemma 4 Vision.",
    )
    image_url: str | None = Field(
        default=None,
        max_length=15_000_000,
        description="Optional alias for image_base64 (data:image/...;base64,...).",
    )


class ExtractBlock(BaseModel):
    """One candidate text block extracted from a web page."""

    id: int = Field(..., ge=0, description="Stable block identifier from content.js.")
    tag: str = Field(default="p", max_length=24, description="HTML tag name (h1, p, li, etc.).")
    text: str = Field(..., max_length=50_000, description="Verbatim text of this block.")


class ExtractRequest(BaseModel):
    """Input payload for POST /api/extract (smart main-article block selection)."""

    title: str = Field(default="", max_length=500, description="Document title.")
    url: str = Field(default="", max_length=2_000, description="Page URL.")
    blocks: list[ExtractBlock] = Field(
        ...,
        max_length=1_000,
        description="Candidate text blocks extracted from the page DOM.",
    )
    use_ai: bool = Field(
        default=True,
        description="Use local Gemma 4 when running; falls back to fast heuristics if offline.",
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


@app.post("/api/extract")
async def extract_article(payload: ExtractRequest) -> dict[str, Any]:
    """Select which page blocks belong to the main article (heuristics + local Gemma 4)."""
    if not payload.blocks:
        raise HTTPException(status_code=400, detail="Field 'blocks' must not be empty.")

    block_dicts = [block.model_dump() for block in payload.blocks]
    return await run_in_threadpool(
        filter_article_blocks,
        blocks=block_dicts,
        title=payload.title,
        url=payload.url,
        use_ai=payload.use_ai,
    )


@app.post("/api/speak")
def speak_text(payload: SpeakRequest) -> Response:
    """Synthesize one normalized sentence chunk into audio/wav using local Piper TTS."""
    if not payload.text.strip():
        raise HTTPException(status_code=400, detail="Field 'text' must not be empty.")

    try:
        wav_bytes, cache_hit, voice_used = tts_engine.synthesize(
            text=payload.text,
            speed=payload.speed,
            voice_name=payload.voice,
        )
    except FileNotFoundError as exc:
        logger.warning("Piper voice model missing: %s", exc)
        raise HTTPException(
            status_code=503,
            detail="Local Romanian Piper voice model is not installed.",
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (RuntimeError, OSError) as exc:
        logger.exception("Piper TTS synthesis failed")
        raise HTTPException(status_code=503, detail="Local TTS synthesis failed.") from exc

    return Response(
        content=wav_bytes,
        media_type="audio/wav",
        headers={
            "X-Audio-Cache": "HIT" if cache_hit else "MISS",
            "X-Voice-Used": voice_used,
        },
    )


@app.post("/api/ask")
def ask_question(payload: AskRequest) -> dict[str, Any]:
    """Answer questions, summarize a page, or describe an image via local Gemma 4."""
    image_input = (payload.image_base64 or payload.image_url or "").strip() or None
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
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except TimeoutError as exc:
        raise HTTPException(status_code=504, detail=str(exc)) from exc
    except ConnectionError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/prewarm")
def prewarm_llm() -> dict[str, Any]:
    """Keep Gemma 4 warm in RAM before live demo so first Q&A response is fast."""
    try:
        return qa_engine.prewarm()
    except TimeoutError as exc:
        logger.warning("Local LLM pre-warm timed out: %s", exc)
        raise HTTPException(status_code=504, detail="Local LLM pre-warm timed out.") from exc
    except ConnectionError as exc:
        logger.warning("Local LLM unreachable during pre-warm: %s", exc)
        raise HTTPException(status_code=503, detail="Local LLM server is not reachable.") from exc
    except Exception as exc:
        logger.exception("Local LLM pre-warm failed")
        raise HTTPException(status_code=503, detail="Local LLM pre-warm failed.") from exc


@app.post("/api/transcribe")
async def transcribe_audio(
    file: UploadFile = File(..., description="Audio recording (wav, webm, ogg, mp3)."),
    language: str = Form(default="ro", description="Spoken language code (default: ro)."),
) -> dict[str, Any]:
    """Optional Phase 2 bonus: transcribe a voice question locally via faster-whisper."""
    audio_bytes = await file.read(MAX_AUDIO_BYTES + 1)
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="Uploaded audio file is empty.")
    if len(audio_bytes) > MAX_AUDIO_BYTES:
        raise HTTPException(
            status_code=413,
            detail="Uploaded audio exceeds the 25 MB limit.",
        )

    try:
        # Run CPU-bound Whisper inference in a worker thread so the event loop stays responsive.
        return await run_in_threadpool(
            stt_engine.transcribe,
            audio_bytes=audio_bytes,
            filename=file.filename or "audio.wav",
            language=language,
        )
    except ImportError as exc:
        logger.warning("Optional STT package missing: %s", exc)
        raise HTTPException(
            status_code=501,
            detail="Optional STT package 'faster-whisper' is not installed.",
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        logger.warning("Local STT unavailable: %s", exc)
        raise HTTPException(status_code=503, detail="Local Whisper STT model is unavailable.") from exc
