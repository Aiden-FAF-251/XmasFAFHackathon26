"""Standalone smoke test suite for Participant 1's backend endpoints.

Run from repository root:
    ./venv/bin/python backend/test_api.py
"""

from __future__ import annotations

import io
from pathlib import Path
import sys
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
import wave

import httpx
from fastapi.testclient import TestClient

# Allow running directly via `python backend/test_api.py` from repo root.
ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.main import app  # noqa: E402

client = TestClient(app)


def test_health() -> None:
    resp = client.get("/api/health")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "ok"
    assert body["offline_mode"] is True
    assert set(body["services"]) == {"nlp", "tts", "qa", "stt"}
    print("[PASS] GET /api/health")


def test_prepare() -> None:
    resp = client.post(
        "/api/prepare",
        json={
            "text": "Conform art. 1, mun. Chişinău alocă 500 MDL pe legis.md. M. Eminescu a scris poezii!",
            "filter_bad_words": True,
        },
    )
    assert resp.status_code == 200, resp.text
    chunks = resp.json()["chunks"]
    assert len(chunks) == 2, f"Expected 2 chunks, got {len(chunks)}"
    assert chunks[0]["id"] == 0
    assert "Chișinău" in chunks[0]["normalized"]

    empty_resp = client.post("/api/prepare", json={"text": "   "})
    assert empty_resp.status_code == 400
    print("[PASS] POST /api/prepare")


def test_speak() -> None:
    phrase = "Bună ziua din municipiul Chișinău!"
    resp1 = client.post("/api/speak", json={"text": phrase})
    assert resp1.status_code == 200, resp1.text
    assert resp1.headers["content-type"] == "audio/wav"

    with wave.open(io.BytesIO(resp1.content), "rb") as wav_file:
        assert wav_file.getnframes() > 0

    resp2 = client.post("/api/speak", json={"text": phrase})
    assert resp2.status_code == 200
    assert resp2.headers["x-audio-cache"] == "HIT"

    empty_resp = client.post("/api/speak", json={"text": ""})
    assert empty_resp.status_code == 400
    print("[PASS] POST /api/speak (WAV synthesis + cache HIT)")


def test_ask_lmstudio_and_vision() -> None:
    seen_payloads: list[dict] = []

    def fake_get(url: str, **_kwargs):
        mock = MagicMock()
        if "1234/v1/models" in url:
            mock.raise_for_status.return_value = None
            mock.json.return_value = {
                "data": [
                    {"id": "text-embedding-nomic"},
                    {"id": "google/gemma-4-e4b"},
                ]
            }
            return mock
        raise httpx.ConnectError("not running")

    def fake_post(_url: str, json: dict | None = None, **_kwargs):
        seen_payloads.append(json or {})
        mock = MagicMock()
        # Simulate a server that rejects reasoning_effort on the Vision call.
        if len(seen_payloads) == 2 and json and "reasoning_effort" in json:
            mock.status_code = 400
            return mock
        mock.status_code = 200
        mock.raise_for_status.return_value = None
        mock.json.return_value = {
            "model": (json or {}).get("model", "google/gemma-4-e4b"),
            "choices": [{"message": {"content": "Răspuns scurt în română."}}],
        }
        return mock

    with patch("backend.qa_engine.httpx.get", side_effect=fake_get), patch(
        "backend.qa_engine.httpx.post", side_effect=fake_post
    ):
        resp_text = client.post(
            "/api/ask",
            json={"page_text": "Art. 1...", "question": "Rezumă pagina."},
        )
        assert resp_text.status_code == 200, resp_text.text
        data = resp_text.json()
        assert data["model"] == "google/gemma-4-e4b"
        assert "latency_ms" in data and data["answer"]
        assert seen_payloads[0]["reasoning_effort"] == "none"

        resp_vision = client.post(
            "/api/ask",
            json={"question": "Descrie imaginea.", "image_base64": "AAAA"},
        )
        assert resp_vision.status_code == 200, resp_vision.text
        assert "reasoning_effort" not in seen_payloads[-1]
        img_part = seen_payloads[-1]["messages"][1]["content"][1]
        assert img_part["image_url"]["url"] == "data:image/png;base64,AAAA"

    print("[PASS] POST /api/ask (LM Studio / Ollama + Vision + fallback)")


def test_transcribe() -> None:
    fake_model = MagicMock()
    fake_model.transcribe.return_value = (
        [SimpleNamespace(text="Ce prevede articolul unu?")],
        SimpleNamespace(language="ro"),
    )
    with patch("backend.stt_engine.stt_engine._get_model", return_value=fake_model):
        resp = client.post(
            "/api/transcribe",
            files={"file": ("voice.wav", b"RIFF0000WAVE", "audio/wav")},
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["text"] == "Ce prevede articolul unu?"

    empty = client.post(
        "/api/transcribe",
        files={"file": ("empty.wav", b"", "audio/wav")},
    )
    assert empty.status_code == 400
    print("[PASS] POST /api/transcribe")


if __name__ == "__main__":
    test_health()
    test_prepare()
    test_speak()
    test_ask_lmstudio_and_vision()
    test_transcribe()
    print("\nAll backend smoke tests passed!")
