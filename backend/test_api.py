"""Standalone smoke and regression test suite for Participant 1's backend endpoints.

Run from repository root:
    ./venv/bin/python backend/test_api.py          # macOS / Linux
    venv\\Scripts\\python.exe backend\\test_api.py   # Windows
"""

from __future__ import annotations

from contextlib import contextmanager
import importlib.util
import io
from pathlib import Path
import sys
import tempfile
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
from backend.nlp_bridge import MAX_SPEAK_CHARS, warmup_nlp  # noqa: E402
from backend.qa_engine import _pick_preferred_model, qa_engine  # noqa: E402
from backend.stt_engine import (  # noqa: E402
    RO_INITIAL_PROMPT,
    _decode_audio_16k,
    _normalize_language,
    _safe_audio_suffix,
    stt_engine,
)
from backend.tts_engine import VOICE_CATALOG, find_local_model, has_chosen_voice, tts_engine  # noqa: E402


def _write_dummy_wav(wav_file: wave.Wave_write) -> None:
    """Write a minimal valid 16-bit mono WAV payload into an open wave writer."""
    wav_file.setnchannels(1)
    wav_file.setsampwidth(2)
    wav_file.setframerate(22050)
    wav_file.writeframes(b"\x00\x00" * 160)


class _FakePiperVoice:
    """Offline stand-in for PiperVoice so tests run without piper-tts or .onnx files."""

    def synthesize_wav(self, _text: str, wav_file: wave.Wave_write, **_kwargs) -> None:
        _write_dummy_wav(wav_file)

    def synthesize(self, _text: str, wav_file: wave.Wave_write, **_kwargs) -> None:
        _write_dummy_wav(wav_file)


def _clear_qa_cache() -> None:
    """Reset any short-lived server-detection cache between mocked backend tests."""
    if hasattr(qa_engine, "invalidate_cache"):
        qa_engine.invalidate_cache()


@contextmanager
def _patch_qa_http(fake_get, fake_post=None):
    """Patch qa_engine's dedicated httpx.Client without affecting FastAPI TestClient."""
    _clear_qa_cache()
    patches = [patch.object(qa_engine._client, "get", side_effect=fake_get)]
    if fake_post is not None:
        patches.append(patch.object(qa_engine._client, "post", side_effect=fake_post))

    for p in patches:
        p.start()
    try:
        yield
    finally:
        for p in reversed(patches):
            p.stop()
        _clear_qa_cache()


def test_health_cors_and_body_limit(client: TestClient) -> None:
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

    # Untrusted external websites must be rejected (403 CSRF guard) and get no CORS header.
    untrusted_get = client.get("/api/health", headers={"Origin": "https://evil.example"})
    assert untrusted_get.status_code == 403, untrusted_get.text
    assert "access-control-allow-origin" not in untrusted_get.headers

    untrusted_post = client.post("/api/prewarm", headers={"Origin": "https://evil.example"})
    assert untrusted_post.status_code == 403, untrusted_post.text

    # Oversized Content-Length must be rejected with 413 before parsing the body.
    too_big = client.post(
        "/api/prepare",
        content=b"{}",
        headers={
            "Content-Type": "application/json",
            "Content-Length": str(30 * 1024 * 1024),
        },
    )
    assert too_big.status_code == 413, too_big.text
    print("[PASS] GET /api/health + CORS/CSRF 403 + 413 body limit + exposed headers")


def test_prepare(client: TestClient) -> None:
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

    # Long unpunctuated text (>5,000 chars) must be split into chunks safe for /api/speak.
    long_text = "cuvant " * 900  # ~6,300 chars
    long_resp = client.post("/api/prepare", json={"text": long_text})
    assert long_resp.status_code == 200, long_resp.text
    long_chunks = long_resp.json()["chunks"]
    assert len(long_chunks) >= 2
    assert all(len(c["normalized"]) <= 5_000 for c in long_chunks)

    # Verify filter_bad_words flag is forwarded to an external nlp.normalizer.
    seen_flags: list[bool] = []

    def fake_normalize(text: str, filter_bad_words: bool = True):
        seen_flags.append(filter_bad_words)
        return {"normalized": text, "changes": []}

    mock_nlp = SimpleNamespace(normalize_text=fake_normalize)
    with patch("backend.nlp_bridge._load_nlp_module", return_value=(mock_nlp, None)):
        r_on = client.post("/api/prepare", json={"text": "Test.", "filter_bad_words": True})
        r_off = client.post("/api/prepare", json={"text": "Test.", "filter_bad_words": False})
        assert r_on.status_code == 200 and r_off.status_code == 200
        assert seen_flags == [True, False]

    # If external nlp.normalizer crashes on one chunk, /api/prepare must fall back gracefully.
    broken_nlp = SimpleNamespace(normalize_text=MagicMock(side_effect=KeyError("boom")))
    with patch("backend.nlp_bridge._load_nlp_module", return_value=(broken_nlp, None)):
        resilient = client.post("/api/prepare", json={"text": "Chişinău."})
        assert resilient.status_code == 200
        assert resilient.json()["chunks"][0]["normalized"] == "Chișinău."

    empty_resp = client.post("/api/prepare", json={"text": "   "})
    assert empty_resp.status_code == 400
    print("[PASS] POST /api/prepare (abbreviations, >5k split, bad_words flag, fallback)")


def test_nlp_integration(client: TestClient) -> None:
    """The real nlp/ module must work through the API, not only the fallback."""
    assert client.get("/api/health").json()["services"]["nlp"] == "ready (nlp.normalizer)"

    # The exact example from PLAN.md.
    text = "Conform art. 1, mun. Chișinău alocă 500 MDL."
    chunks = client.post("/api/prepare", json={"text": text}).json()["chunks"]
    assert chunks == [
        {
            "id": 0,
            "original": text,
            "normalized": "Conform articolul unu, municipiul Chișinău alocă cinci sute de lei moldovenești.",
            "changes": [
                {"from": "art. 1", "to": "articolul unu", "source": "context_ai"},
                {"from": "mun.", "to": "municipiul", "source": "rule"},
                {"from": "500 MDL", "to": "cinci sute de lei moldovenești", "source": "rule"},
            ],
        }
    ], chunks

    # Street abbreviations must not end a sentence.
    address = client.post(
        "/api/prepare", json={"text": "Stau la bl. 5, et. 2, sc. 1. Sunați la tel. 022 123 456."}
    )
    assert len(address.json()["chunks"]) == 2, address.json()
    street = client.post("/api/prepare", json={"text": "Locuiește pe șos. Hîncești. Are casă."})
    assert len(street.json()["chunks"]) == 2, street.json()["chunks"]
    print("[PASS] NLP integration (PLAN.md example, health, abbreviations)")


def test_spoken_length(client: TestClient) -> None:
    """Numbers get much longer when spelled out, but /api/speak accepts 5,000 characters."""
    text = "9999 " * 1000
    chunks = client.post("/api/prepare", json={"text": text}).json()["chunks"]
    assert max(len(c["normalized"]) for c in chunks) <= MAX_SPEAK_CHARS
    assert [c["id"] for c in chunks] == list(range(len(chunks)))
    assert " ".join(c["original"] for c in chunks) == text.strip()
    print("[PASS] Chunks stay short enough for /api/speak after normalization")


def test_nlp_problems(client: TestClient) -> None:
    """A missing package is reported, and a failed warm-up never stops the server."""
    real_find_spec = importlib.util.find_spec

    def without_sklearn(name: str, *args):
        return None if name == "sklearn" else real_find_spec(name, *args)

    with patch("importlib.util.find_spec", side_effect=without_sklearn):
        status = client.get("/api/health").json()["services"]["nlp"]
        assert "scikit-learn" in status, status

    with patch("nlp.disambiguator.warmup", side_effect=RuntimeError("boom")) as warmup:
        assert warmup_nlp() is False
        with TestClient(app) as other_client:
            assert other_client.get("/api/health").status_code == 200
        assert warmup.call_count == 2, "the server must warm up the classifier on start"
    print("[PASS] NLP problems (missing scikit-learn reported, failed warm-up survived)")


def test_speak(client: TestClient) -> None:
    phrase = "Bună ziua din municipiul Chișinău!"
    fake_voice = _FakePiperVoice()

    def fake_find_local_model(voice_name: str | None = None):
        if voice_name is not None and voice_name not in VOICE_CATALOG:
            raise ValueError(f"Unknown voice '{voice_name}'.")
        return (voice_name or "mihai-medium", Path("fake-model.onnx"))

    tts_engine._cache.clear()
    tts_engine._voices.clear()
    if hasattr(tts_engine, "_cache_bytes"):
        tts_engine._cache_bytes = 0

    fake_piper_cls = SimpleNamespace(load=lambda _path: fake_voice)
    with patch("backend.tts_engine.find_local_model", side_effect=fake_find_local_model), patch(
        "backend.tts_engine.PiperVoice", fake_piper_cls
    ):
        resp1 = client.post("/api/speak", json={"text": phrase, "speed": 1.0})
        assert resp1.status_code == 200, resp1.text
        assert resp1.headers["content-type"] == "audio/wav"
        assert resp1.headers.get("x-audio-cache") == "MISS"
        assert resp1.headers.get("x-voice-used") == "mihai-medium"

        with wave.open(io.BytesIO(resp1.content), "rb") as wav_file:
            assert wav_file.getnframes() > 0

        resp2 = client.post("/api/speak", json={"text": phrase, "speed": 1.0})
        assert resp2.status_code == 200
        assert resp2.headers["x-audio-cache"] == "HIT"
        assert resp2.headers.get("x-voice-used") == "mihai-medium"

        # Speed bounds validation (0.5..2.0).
        assert client.post("/api/speak", json={"text": phrase, "speed": 0.5}).status_code == 200
        assert client.post("/api/speak", json={"text": phrase, "speed": 0.1}).status_code == 422
        assert client.post("/api/speak", json={"text": phrase, "speed": 3.0}).status_code == 422

        empty_resp = client.post("/api/speak", json={"text": ""})
        assert empty_resp.status_code == 400

        bad_voice = client.post("/api/speak", json={"text": phrase, "voice": "nonexistent"})
        assert bad_voice.status_code == 400
    print("[PASS] POST /api/speak (mocked WAV synthesis, MISS->HIT, speed 422, voice validation)")


def test_voice_choice() -> None:
    with tempfile.TemporaryDirectory() as folder, patch("backend.tts_engine.MODELS_DIR", Path(folder)):
        assert not has_chosen_voice()
        for name, is_chosen in (("liana-medium", False), ("mihai-medium", True)):
            model = Path(folder) / VOICE_CATALOG[name]["filename"]
            model.touch()
            Path(f"{model}.json").touch()
            assert find_local_model()[0] == name, "Liana is only used while Mihai is missing"
            assert has_chosen_voice() == is_chosen, "Liana alone must not stop the download of Mihai"
    print("[PASS] Voice choice (Mihai first, Liana as a backup)")


def test_ask_lmstudio_vision_and_security(client: TestClient) -> None:
    # Model priority: gemma4:e4b > gemma4:e2b (8 GB fallback) > other models.
    assert _pick_preferred_model(["llama3.2", "gemma4:e2b", "gemma4:e4b"], "default") == "gemma4:e4b"
    assert _pick_preferred_model(["llama3.2", "gemma4:e2b"], "default") == "gemma4:e2b"

    # Empty question must fail with 400 before contacting any local LLM.
    empty_q = client.post("/api/ask", json={"page_text": "Art. 1...", "question": "   "})
    assert empty_q.status_code == 400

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
        # Simulate HTTP 400 rejection of reasoning_effort on Vision call.
        if len(seen_payloads) == 2 and json and "reasoning_effort" in json:
            mock.status_code = 400
            return mock
        # Simulate HTTP 422 rejection of reasoning_effort on the 3rd request.
        if len(seen_payloads) == 4 and json and "reasoning_effort" in json:
            mock.status_code = 422
            return mock
        mock.status_code = 200
        mock.raise_for_status.return_value = None
        mock.json.return_value = {
            "model": (json or {}).get("model", "google/gemma-4-e4b"),
            "choices": [{"message": {"content": "Răspuns scurt în română."}}],
        }
        return mock

    with _patch_qa_http(fake_get, fake_post):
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

        # HTTP 422 rejection of reasoning_effort must also retry cleanly without it.
        resp_422_retry = client.post(
            "/api/ask",
            json={"page_text": "Art. 1...", "question": "Rezumă.", "image_base64": "   "},
        )
        assert resp_422_retry.status_code == 200, resp_422_retry.text
        assert "reasoning_effort" not in seen_payloads[-1]

        # SSRF / allowlist guard: remote, file://, gopher://, and non-base64 payloads must fail.
        for bad_img in ("https://evil.example/a.png", "file:///etc/passwd", "gopher://127.0.0.1"):
            bad_resp = client.post(
                "/api/ask",
                json={"question": "Descrie.", "image_url": bad_img},
            )
            assert bad_resp.status_code == 400, bad_img

    # Empty LLM answer must return 502 instead of HTTP 200 with "".
    def fake_empty_post(_url: str, json: dict | None = None, **_kwargs):
        mock = MagicMock()
        mock.status_code = 200
        mock.raise_for_status.return_value = None
        mock.json.return_value = {"model": "google/gemma-4-e4b", "choices": [{"message": {"content": "   "}}]}
        return mock

    with _patch_qa_http(fake_get, fake_empty_post):
        empty_ans = client.post("/api/ask", json={"page_text": "Art. 1...", "question": "Rezumă."})
        assert empty_ans.status_code == 502, empty_ans.text

    # Non-JSON service on port 1234 must not crash /api/health.
    bad_json_resp = MagicMock()
    bad_json_resp.raise_for_status.return_value = None
    bad_json_resp.json.side_effect = ValueError("not json")
    with _patch_qa_http(lambda *_a, **_kw: bad_json_resp):
        assert client.get("/api/health").status_code == 200

    # Timeout from local LLM should return 504 cleanly instead of crashing with 500.
    def raise_timeout(*_a, **_kw):
        raise httpx.ReadTimeout("timed out")

    with _patch_qa_http(fake_get, raise_timeout):
        timed_out = client.post(
            "/api/ask",
            json={"page_text": "Art. 1...", "question": "Rezumă."},
        )
        assert timed_out.status_code == 504

    print("[PASS] POST /api/ask (Gemma 4 priority, Vision, 422 retry, empty 502, SSRF, 504)")


def test_prewarm_ollama(client: TestClient) -> None:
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

    with _patch_qa_http(fake_get, fake_post):
        resp = client.post("/api/prewarm")
        assert resp.status_code == 200, resp.text
        assert captured["url"].endswith("/api/generate")
        assert captured["json"]["keep_alive"] == -1
        assert captured["json"]["model"] == "gemma4:e4b"

    def raise_timeout(*_a, **_kw):
        raise httpx.ReadTimeout("timed out")

    with _patch_qa_http(fake_get, raise_timeout):
        assert client.post("/api/prewarm").status_code == 504

    def raise_connect_err(*_a, **_kw):
        raise httpx.ConnectError("connection refused")

    with _patch_qa_http(fake_get, raise_connect_err):
        assert client.post("/api/prewarm").status_code == 503

    print("[PASS] POST /api/prewarm (Ollama keep_alive=-1, 504 timeout, 503 connect error)")


def test_transcribe(client: TestClient) -> None:
    assert _safe_audio_suffix("../../evil.exe") == ".wav"
    assert _safe_audio_suffix("voice.WEBM") == ".webm"
    assert _normalize_language("auto") is None
    assert _normalize_language("   ") == "ro"
    assert _normalize_language("") == "ro"

    fake_model = MagicMock()
    fake_model.transcribe.return_value = (
        [SimpleNamespace(text="Ce prevede articolul unu?")],
        SimpleNamespace(language="ro"),
    )
    fake_pcm = [0.0, 0.1]
    with patch("backend.stt_engine.stt_engine._get_model", return_value=fake_model), patch(
        "backend.stt_engine._decode_audio_16k", return_value=fake_pcm
    ):
        resp_ro = client.post(
            "/api/transcribe",
            files={"file": ("voice.wav", b"RIFF0000WAVE", "audio/wav")},
            data={"language": "   "},
        )
        assert resp_ro.status_code == 200, resp_ro.text
        assert resp_ro.json()["text"] == "Ce prevede articolul unu?"
        # Blank language defaults to 'ro' with Romanian domain prompt and anti-hallucination flag.
        ro_kwargs = fake_model.transcribe.call_args.kwargs
        assert ro_kwargs["language"] == "ro"
        assert ro_kwargs["condition_on_previous_text"] is False
        assert ro_kwargs["initial_prompt"] == RO_INITIAL_PROMPT

        resp_auto = client.post(
            "/api/transcribe",
            files={"file": ("voice.wav", b"RIFF0000WAVE", "audio/wav")},
            data={"language": "auto"},
        )
        assert resp_auto.status_code == 200, resp_auto.text
        auto_kwargs = fake_model.transcribe.call_args.kwargs
        assert auto_kwargs["language"] is None
        assert "initial_prompt" not in auto_kwargs

    empty = client.post(
        "/api/transcribe",
        files={"file": ("empty.wav", b"", "audio/wav")},
    )
    assert empty.status_code == 400

    # Missing optional faster-whisper dependency must return 501.
    with patch(
        "backend.stt_engine.stt_engine._get_model",
        side_effect=ImportError("faster-whisper is not installed"),
    ):
        missing_stt = client.post(
            "/api/transcribe",
            files={"file": ("voice.wav", b"RIFF0000WAVE", "audio/wav")},
        )
        assert missing_stt.status_code == 501, missing_stt.text

    # Uncached model in strict offline mode (STT_ALLOW_DOWNLOAD unset) must return 503.
    with patch(
        "backend.stt_engine.stt_engine._get_model",
        side_effect=RuntimeError("Whisper model 'small' is not cached locally."),
    ):
        offline_err = client.post(
            "/api/transcribe",
            files={"file": ("voice.wav", b"RIFF0000WAVE", "audio/wav")},
        )
        assert offline_err.status_code == 503, offline_err.text

    # Corrupted audio decoding error must return 400 with sanitized error detail.
    with patch("backend.stt_engine.stt_engine._get_model", return_value=fake_model), patch(
        "backend.stt_engine._decode_audio_16k",
        side_effect=ValueError("Could not decode uploaded audio: invalid or unsupported format."),
    ):
        corrupt = client.post(
            "/api/transcribe",
            files={"file": ("broken.webm", b"not-audio", "audio/webm")},
        )
        assert corrupt.status_code == 400
        assert "/tmp" not in corrupt.json()["detail"] and "/var/" not in corrupt.json()["detail"]

    # Real in-memory PyAV decoder checks (when optional STT deps are installed).
    if stt_engine.is_installed():
        # Valid 0.1s WAV must decode to float32 samples in [-1, 1].
        short_buf = io.BytesIO()
        with wave.open(short_buf, "wb") as wf:
            _write_dummy_wav(wf)
        pcm = _decode_audio_16k(short_buf.getvalue(), max_seconds=2)
        assert len(pcm) > 0

        # Audio exceeding max_seconds must raise ValueError cleanly.
        long_buf = io.BytesIO()
        with wave.open(long_buf, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(16000)
            wf.writeframes(b"\x00\x00" * (16000 * 3))
        try:
            _decode_audio_16k(long_buf.getvalue(), max_seconds=1)
            raise AssertionError("Expected duration limit ValueError")
        except ValueError as exc:
            assert "1-second limit" in str(exc)

        # 0-frame WAV must fail cleanly with ValueError.
        zero_buf = io.BytesIO()
        with wave.open(zero_buf, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(16000)
            wf.writeframes(b"")
        try:
            _decode_audio_16k(zero_buf.getvalue())
            raise AssertionError("Expected empty audio frames ValueError")
        except ValueError as exc:
            assert "no audible frames" in str(exc)

        # Corrupt bytes via HTTP endpoint must return 400 cleanly.
        with patch("backend.stt_engine.stt_engine._get_model", return_value=fake_model):
            real_corrupt = client.post(
                "/api/transcribe",
                files={"file": ("broken.webm", b"not-audio", "audio/webm")},
            )
            assert real_corrupt.status_code == 400

    oversized = client.post(
        "/api/transcribe",
        files={"file": ("big.wav", b"0" * (MAX_AUDIO_BYTES + 1), "audio/wav")},
    )
    assert oversized.status_code == 413
    print("[PASS] POST /api/transcribe (suffix, prompt, PyAV in-memory, duration, 501/503/400/413)")


def test_extract_article(client: TestClient) -> None:
    sample_blocks = [
        {"id": 0, "tag": "h1", "text": "Guvernul aprobă bugetul pentru 2026"},
        {"id": 1, "tag": "p", "text": "Conform art. 1, Ministerul Finanțelor alocă 500 MDL per elev."},
        {"id": 2, "tag": "p", "text": "Foto: Ion Popescu / Arhiva redacției"},
        {"id": 3, "tag": "p", "text": "Distribuie pe Facebook"},
        {"id": 4, "tag": "p", "text": "Autor: Redacția Știri. Citește mai multe în rubrica Politică."},
        {"id": 5, "tag": "p", "text": "Abonează-te la canalul nostru de Telegram pentru ultimele știri!"},
        {"id": 6, "tag": "p", "text": "Trimite cererea la primărie în termen de 10 zile."},
        {"id": 7, "tag": "p", "text": "Credit: dobânda anuală efectivă este de 8%."},
    ]

    # 1) Offline LLM fallback: drops captions/buttons/promos, NEVER drops real sentences ("Trimite...", "Credit:...").
    def offline_get(*_a, **_kw):
        raise httpx.ConnectError("not running")

    with _patch_qa_http(offline_get):
        resp = client.post(
            "/api/extract",
            json={"title": "Buget 2026", "url": "https://stiri.test/1", "blocks": sample_blocks},
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["used_ai"] is False
        assert body["keep_ids"] == [0, 1, 4, 6, 7], body
        assert set(body["dropped_ids"]) == {2, 3, 5}, body

    # 2) Local Gemma 4 running: handles <think>{...}</think> + markdown fences around keep_ids JSON.
    def fake_get(url: str, **_kwargs):
        if "1234/v1/models" in url:
            mock = MagicMock()
            mock.raise_for_status.return_value = None
            mock.json.return_value = {"data": [{"id": "google/gemma-4-e4b"}]}
            return mock
        raise httpx.ConnectError("not running")

    def fake_ai_post(_url: str, json: dict | None = None, **_kwargs):
        mock = MagicMock()
        mock.status_code = 200
        mock.raise_for_status.return_value = None
        mock.json.return_value = {
            "model": "google/gemma-4-e4b",
            "choices": [
                {
                    "message": {
                        "content": '<think>Verific {bloc 4}: e zgomot editorial.</think>\n```json\n{"keep_ids": [0, 1, 6, 7]}\n```'
                    }
                }
            ],
        }
        return mock

    with _patch_qa_http(fake_get, fake_ai_post):
        resp_ai = client.post(
            "/api/extract",
            json={"title": "Buget 2026", "url": "https://stiri.test/1", "blocks": sample_blocks},
        )
        assert resp_ai.status_code == 200, resp_ai.text
        ai_body = resp_ai.json()
        assert ai_body["used_ai"] is True
        assert ai_body["model"] == "google/gemma-4-e4b"
        assert ai_body["keep_ids"] == [0, 1, 6, 7], ai_body
        assert set(ai_body["dropped_ids"]) == {2, 3, 4, 5}, ai_body

    # 3) Safety guardrail: if the LLM returns empty keep_ids, fall back to heuristic IDs.
    def fake_empty_keep_post(_url: str, json: dict | None = None, **_kwargs):
        mock = MagicMock()
        mock.status_code = 200
        mock.raise_for_status.return_value = None
        mock.json.return_value = {
            "model": "google/gemma-4-e4b",
            "choices": [{"message": {"content": '{"keep_ids": []}'}}],
        }
        return mock

    with _patch_qa_http(fake_get, fake_empty_keep_post):
        resp_safe = client.post(
            "/api/extract",
            json={"title": "Buget 2026", "blocks": sample_blocks},
        )
        assert resp_safe.status_code == 200
        safe_body = resp_safe.json()
        assert safe_body["used_ai"] is False
        assert safe_body["keep_ids"] == [0, 1, 4, 6, 7]

    # 4) Aggressive-drop guardrail: if LLM drops >88% of a multi-paragraph article, fall back safely.
    long_article = [
        {"id": 0, "tag": "h1", "text": "Titlu scurt"},
        *[
            {
                "id": i,
                "tag": "p",
                "text": f"Paragraful numărul {i} conține informații detaliate despre proiectul de lege adoptat de Parlamentul Republicii Moldova.",
            }
            for i in range(1, 8)
        ],
    ]

    def fake_wipeout_post(_url: str, json: dict | None = None, **_kwargs):
        mock = MagicMock()
        mock.status_code = 200
        mock.raise_for_status.return_value = None
        mock.json.return_value = {
            "model": "google/gemma-4-e4b",
            "choices": [{"message": {"content": '{"keep_ids": [0]}'}}],
        }
        return mock

    with _patch_qa_http(fake_get, fake_wipeout_post):
        resp_wipe = client.post("/api/extract", json={"title": "Lege", "blocks": long_article})
        assert resp_wipe.status_code == 200
        wipe_body = resp_wipe.json()
        assert wipe_body["used_ai"] is False
        assert wipe_body["keep_ids"] == list(range(8))

    # 5) Empty blocks must be rejected with 400.
    assert client.post("/api/extract", json={"blocks": []}).status_code == 400
    print("[PASS] POST /api/extract (no false positives, <think> JSON, empty & wipeout guardrails, 400)")


def main() -> None:
    with TestClient(app) as client:
        test_health_cors_and_body_limit(client)
        test_prepare(client)
        test_nlp_integration(client)
        test_spoken_length(client)
        test_nlp_problems(client)
        test_speak(client)
        test_voice_choice()
        test_ask_lmstudio_vision_and_security(client)
        test_prewarm_ollama(client)
        test_transcribe(client)
        test_extract_article(client)
    print("\nAll backend smoke & regression tests passed!")


if __name__ == "__main__":
    main()
