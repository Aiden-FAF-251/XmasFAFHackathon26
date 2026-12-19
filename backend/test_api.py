"""Standalone smoke and regression test suite for Participant 1's backend endpoints.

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

from backend.main import MAX_AUDIO_BYTES, app  # noqa: E402
from backend.qa_engine import _pick_preferred_model  # noqa: E402
from backend.stt_engine import _safe_audio_suffix  # noqa: E402

client = TestClient(app)


def test_health_and_cors() -> None:
    resp = client.get(
        "/api/health",
        headers={"Origin": "chrome-extension://abcdefghijklmnopabcdefghijklmnop"},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "ok"
    assert body["offline_mode"] is True
    assert set(body["services"]) == {"nlp", "tts", "qa", "stt"}
    assert resp.headers.get("access-control-allow-origin") == (
        "chrome-extension://abcdefghijklmnopabcdefghijklmnop"
    )
    exposed = resp.headers.get("access-control-expose-headers", "")
    assert "X-Audio-Cache" in exposed and "X-Voice-Used" in exposed

    # Untrusted external websites must NOT receive CORS permission to hit localhost:8000.
    untrusted = client.get("/api/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in untrusted.headers
    print("[PASS] GET /api/health + CORS allow/block + exposed headers")


def test_prepare() -> None:
    resp = client.post(
        "/api/prepare",
        json={
            "text": (
                "Conform art. 1, mun. Chişinău alocă 500 MDL pe legis.md. "
                "M. Eminescu a scris poezii!"
            ),
            "filter_bad_words": True,
        },
    )
    assert resp.status_code == 200, resp.text
    chunks = resp.json()["chunks"]
    assert len(chunks) == 2, f"Expected 2 chunks, got {len(chunks)}"
    assert chunks[0]["id"] == 0
    assert "Chișinău" in chunks[0]["normalized"]

    # Regression: words ending in -p., -tel., -art., -cap. must still split sentences.
    reg = client.post(
        "/api/prepare",
        json={"text": "El a ajuns la timp. Stă la hotel. Acesta este un start. Final."},
    )
    assert reg.status_code == 200
    assert len(reg.json()["chunks"]) == 4, reg.json()["chunks"]

    # Blank lines should separate headings from body text even without trailing punctuation.
    para = client.post(
        "/api/prepare",
        json={"text": "Capitolul I\n\nArt. 1. Prezenta lege se aplică imediat."},
    )
    assert para.status_code == 200
    assert len(para.json()["chunks"]) == 2, para.json()["chunks"]

    # Numbered lists should not break after '1.' while years at sentence end should split.
    numbered = client.post(
        "/api/prepare",
        json={"text": "1. Legea intră în vigoare în 2026. 2. Se aplică tuturor."},
    )
    assert numbered.status_code == 200
    assert len(numbered.json()["chunks"]) == 2, numbered.json()["chunks"]

    # 'art. 1.' at the end of a full sentence must still split the next sentence.
    art_end = client.post(
        "/api/prepare",
        json={"text": "Prezenta lege modifică art. 1. Parlamentul adoptă prezenta lege."},
    )
    assert art_end.status_code == 200
    assert len(art_end.json()["chunks"]) == 2, art_end.json()["chunks"]

    # If external nlp.normalizer crashes on one chunk, /api/prepare must fall back gracefully.
    broken_nlp = SimpleNamespace(normalize_text=MagicMock(side_effect=KeyError("boom")))
    with patch("backend.nlp_bridge._load_nlp_module", return_value=(broken_nlp, None)):
        resilient = client.post("/api/prepare", json={"text": "Chişinău."})
        assert resilient.status_code == 200
        assert resilient.json()["chunks"][0]["normalized"] == "Chișinău."

    empty_resp = client.post("/api/prepare", json={"text": "   "})
    assert empty_resp.status_code == 400
    print("[PASS] POST /api/prepare (abbreviations, word boundaries, paragraphs, fallback)")


def test_speak() -> None:
    phrase = "Bună ziua din municipiul Chișinău!"
    resp1 = client.post("/api/speak", json={"text": phrase})
    assert resp1.status_code == 200, resp1.text
    assert resp1.headers["content-type"] == "audio/wav"
    assert resp1.headers.get("x-voice-used")

    with wave.open(io.BytesIO(resp1.content), "rb") as wav_file:
        assert wav_file.getnframes() > 0

    resp2 = client.post("/api/speak", json={"text": phrase})
    assert resp2.status_code == 200
    assert resp2.headers["x-audio-cache"] == "HIT"

    empty_resp = client.post("/api/speak", json={"text": ""})
    assert empty_resp.status_code == 400

    bad_voice = client.post("/api/speak", json={"text": phrase, "voice": "nonexistent"})
    assert bad_voice.status_code == 400
    print("[PASS] POST /api/speak (WAV synthesis, cache HIT, voice validation)")


def test_ask_lmstudio_vision_and_security() -> None:
    # Model priority: gemma4:e4b > gemma4:e2b (8 GB fallback) > other models.
    assert _pick_preferred_model(["llama3.2", "gemma4:e2b", "gemma4:e4b"], "default") == "gemma4:e4b"
    assert _pick_preferred_model(["llama3.2", "gemma4:e2b"], "default") == "gemma4:e2b"

    seen_payloads: list[dict] = []

    def fake_get(url: str, **_kwargs):
        mock = MagicMock()
        if "1234/v1/models" in url:
            mock.raise_for_status.return_value = None
            mock.json.return_value = {
                "data": [
                    {"id": "text-embedding-nomic"},
                    {"id": "other-local-model"},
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

        # Whitespace-only image_base64 with valid page_text must be treated as text-only Q&A.
        blank_img = client.post(
            "/api/ask",
            json={"page_text": "Art. 1...", "question": "Rezumă.", "image_base64": "   "},
        )
        assert blank_img.status_code == 200, blank_img.text

        # SSRF / allowlist guard: remote, file://, gopher://, and non-base64 payloads must fail.
        for bad_img in ("https://evil.example/a.png", "file:///etc/passwd", "gopher://127.0.0.1"):
            bad_resp = client.post(
                "/api/ask",
                json={"question": "Descrie.", "image_url": bad_img},
            )
            assert bad_resp.status_code == 400, bad_img

    # Non-JSON service on port 1234 must not crash /api/health.
    bad_json_resp = MagicMock()
    bad_json_resp.raise_for_status.return_value = None
    bad_json_resp.json.side_effect = ValueError("not json")
    with patch("backend.qa_engine.httpx.get", return_value=bad_json_resp):
        assert client.get("/api/health").status_code == 200

    # Timeout from local LLM should return 504 cleanly instead of crashing with 500.
    with patch("backend.qa_engine.httpx.get", side_effect=fake_get), patch(
        "backend.qa_engine.httpx.post", side_effect=httpx.ReadTimeout("timed out")
    ):
        timed_out = client.post(
            "/api/ask",
            json={"page_text": "Art. 1...", "question": "Rezumă."},
        )
        assert timed_out.status_code == 504

    print("[PASS] POST /api/ask (Gemma 4 priority, Vision, SSRF block, 504 timeout)")


def test_prewarm_ollama() -> None:
    captured: dict = {}

    def fake_get(url: str, **_kwargs):
        if "11434/v1/models" in url:
            mock = MagicMock()
            mock.raise_for_status.return_value = None
            mock.json.return_value = {"data": [{"id": "gemma4:e4b"}]}
            return mock
        raise httpx.ConnectError("not running")

    def fake_post(url: str, json: dict | None = None, **_kwargs):
        captured["url"] = url
        captured["json"] = json
        mock = MagicMock()
        mock.raise_for_status.return_value = None
        return mock

    with patch("backend.qa_engine.httpx.get", side_effect=fake_get), patch(
        "backend.qa_engine.httpx.post", side_effect=fake_post
    ):
        resp = client.post("/api/prewarm")
        assert resp.status_code == 200, resp.text
        assert captured["url"].endswith("/api/generate")
        assert captured["json"]["keep_alive"] == -1
        assert captured["json"]["model"] == "gemma4:e4b"

    with patch("backend.qa_engine.httpx.get", side_effect=fake_get), patch(
        "backend.qa_engine.httpx.post", side_effect=httpx.ReadTimeout("timed out")
    ):
        assert client.post("/api/prewarm").status_code == 504

    print("[PASS] POST /api/prewarm (Ollama keep_alive=-1 + 504 timeout)")


def test_transcribe() -> None:
    assert _safe_audio_suffix("../../evil.exe") == ".wav"
    assert _safe_audio_suffix("voice.WEBM") == ".webm"

    fake_model = MagicMock()
    fake_model.transcribe.return_value = (
        [SimpleNamespace(text="Ce prevede articolul unu?")],
        SimpleNamespace(language="ro"),
    )
    with patch("backend.stt_engine.stt_engine._get_model", return_value=fake_model):
        resp = client.post(
            "/api/transcribe",
            files={"file": ("voice.wav", b"RIFF0000WAVE", "audio/wav")},
            data={"language": "auto"},
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["text"] == "Ce prevede articolul unu?"
        # 'auto' must be converted to None for faster-whisper auto-detection.
        assert fake_model.transcribe.call_args.kwargs["language"] is None

    empty = client.post(
        "/api/transcribe",
        files={"file": ("empty.wav", b"", "audio/wav")},
    )
    assert empty.status_code == 400

    # Corrupted audio decoding error must return 400 instead of unhandled 500.
    corrupt_model = MagicMock()
    corrupt_model.transcribe.side_effect = OSError("Invalid data found when processing input")
    with patch("backend.stt_engine.stt_engine._get_model", return_value=corrupt_model):
        corrupt = client.post(
            "/api/transcribe",
            files={"file": ("broken.webm", b"not-audio", "audio/webm")},
        )
        assert corrupt.status_code == 400

    oversized = client.post(
        "/api/transcribe",
        files={"file": ("big.wav", b"0" * (MAX_AUDIO_BYTES + 1), "audio/wav")},
    )
    assert oversized.status_code == 413
    print("[PASS] POST /api/transcribe (suffix allowlist, auto lang, corrupt 400, 413 limit)")


if __name__ == "__main__":
    test_health_and_cors()
    test_prepare()
    test_speak()
    test_ask_lmstudio_vision_and_security()
    test_prewarm_ollama()
    test_transcribe()
    print("\nAll backend smoke & regression tests passed!")
