"""FastAPI backend for Sovereign Romanian AI Reader (100% local & offline)."""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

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


@app.get("/api/health")
def health_check() -> dict:
    """Quick readiness check for the extension and startup scripts."""
    return {
        "status": "ok",
        "offline_mode": True,
        "services": {
            "nlp": "not_connected",
            "tts": "not_connected",
            "qa": "not_connected",
            "stt": "not_connected",
        },
    }
