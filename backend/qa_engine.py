"""Local LLM Q&A, Summarization, and Vision wrapper (LM Studio + Ollama).

Uses the OpenAI-compatible /v1/chat/completions API supported by BOTH:
  - LM Studio (default http://localhost:1234, e.g. google/gemma-4-e4b)
  - Ollama    (default http://localhost:11434, e.g. gemma4:e4b)

Override via environment variables when needed:
  - LLM_BASE_URL (or OLLAMA_URL)
  - LLM_MODEL
"""

from __future__ import annotations

import os
import time
from typing import Any

import httpx

CANDIDATE_SERVERS = (
    ("lmstudio", "http://localhost:1234", "google/gemma-4-e4b"),
    ("ollama", "http://localhost:11434", "gemma4:e4b"),
)
MAX_CONTEXT_CHARS = 12000

SYSTEM_PROMPT = (
    "Ești un asistent local și confidențial pentru citirea documentelor din Republica Moldova "
    "și România. Răspunde clar, concis și exclusiv în limba română (cu diacritice corecte: "
    "ă, â, î, ș, ț), bazându-te pe textul sau imaginea furnizată."
)


def _normalize_image_url(image_input: str) -> str:
    """Accept either a data:image/... URL or raw base64 and return a valid image_url."""
    cleaned = image_input.strip()
    if cleaned.startswith(("data:", "http://", "https://")):
        return cleaned
    return f"data:image/png;base64,{cleaned}"


def _fetch_models(base_url: str, timeout: float = 0.4) -> list[str] | None:
    """Query OpenAI-compatible GET /v1/models; return non-embed model IDs or None."""
    try:
        resp = httpx.get(f"{base_url}/v1/models", timeout=timeout)
        resp.raise_for_status()
        items = resp.json().get("data", [])
        ids = [str(m.get("id", "")) for m in items if m.get("id")]
        return [mid for mid in ids if "embed" not in mid.lower()]
    except httpx.HTTPError:
        return None


class LocalQAEngine:
    """Auto-detecting local client for LM Studio and Ollama (Gemma 4)."""

    def __init__(self) -> None:
        self._env_url = (os.getenv("LLM_BASE_URL") or os.getenv("OLLAMA_URL") or "").rstrip("/")
        self._env_model = os.getenv("LLM_MODEL", "").strip()

    def _detect_server(self) -> tuple[str, str, list[str]] | None:
        """Find a running local LLM server (env URL first, then LM Studio, then Ollama)."""
        if self._env_url:
            models = _fetch_models(self._env_url, timeout=0.5)
            return ("custom", self._env_url, models) if models is not None else None

        for kind, url, _ in CANDIDATE_SERVERS:
            models = _fetch_models(url, timeout=0.4)
            if models is not None:
                return kind, url, models
        return None

    def _resolve_target(self) -> tuple[str, str, str]:
        """Return (server_kind, base_url, model_id) for requests."""
        detected = self._detect_server()
        if detected is not None:
            kind, url, models = detected
            if self._env_model:
                return kind, url, self._env_model
            if models:
                return kind, url, models[0]
            default_model = next((m for k, _, m in CANDIDATE_SERVERS if k == kind), "google/gemma-4-e4b")
            return kind, url, default_model

        fallback_url = self._env_url or CANDIDATE_SERVERS[0][1]
        fallback_model = self._env_model or CANDIDATE_SERVERS[0][2]
        return "offline", fallback_url, fallback_model

    def status(self) -> str:
        """Fast status check for GET /api/health (never blocks >0.8s)."""
        detected = self._detect_server()
        if detected is None:
            return "offline (start LM Studio on :1234 or Ollama on :11434)"
        kind, _, models = detected
        chosen = self._env_model or (models[0] if models else "no_model_loaded")
        return f"ready ({kind}: {chosen})"

    def _build_messages(
        self, page_text: str, question: str, image_input: str | None
    ) -> list[dict[str, Any]]:
        """Build OpenAI-compatible text or multimodal (Vision) messages."""
        trimmed = page_text.strip()[:MAX_CONTEXT_CHARS]
        prompt = (
            f"Textul paginii:\n{trimmed}\n\nÎntrebare / Cerință:\n{question.strip()}"
            if trimmed
            else question.strip()
        )
        if image_input:
            user_content: Any = [
                {"type": "text", "text": prompt},
                {"type": "image_url", "image_url": {"url": _normalize_image_url(image_input)}},
            ]
        else:
            user_content = prompt

        return [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_content},
        ]

    def _post_completion(self, base_url: str, payload: dict[str, Any]) -> dict[str, Any]:
        """Send /v1/chat/completions; retry without reasoning_effort if server rejects it."""
        url = f"{base_url}/v1/chat/completions"
        try:
            resp = httpx.post(url, json=payload, timeout=120.0)
            if resp.status_code == 400 and "reasoning_effort" in payload:
                retry_payload = {k: v for k, v in payload.items() if k != "reasoning_effort"}
                resp = httpx.post(url, json=retry_payload, timeout=120.0)
            resp.raise_for_status()
            return resp.json()
        except httpx.ConnectError as exc:
            raise ConnectionError(
                f"Local LLM server is not reachable at {base_url}. "
                "Start LM Studio (localhost:1234) or Ollama (localhost:11434)."
            ) from exc
        except httpx.HTTPStatusError as exc:
            detail = exc.response.text[:300]
            raise RuntimeError(f"LLM server returned HTTP {exc.response.status_code}: {detail}") from exc

    def ask(
        self,
        page_text: str,
        question: str,
        image_input: str | None = None,
    ) -> dict[str, Any]:
        """Query local Gemma 4 (LM Studio or Ollama) and return {answer, latency_ms, model}."""
        _, base_url, model_name = self._resolve_target()
        payload = {
            "model": model_name,
            "messages": self._build_messages(page_text, question, image_input),
            "temperature": 0.2,
            "stream": False,
            # Disable hidden chain-of-thought so Gemma 4 responds fast during live demo.
            "reasoning_effort": "none",
        }

        started = time.perf_counter()
        data = self._post_completion(base_url, payload)
        latency_ms = int((time.perf_counter() - started) * 1000)

        choices = data.get("choices", [])
        answer = choices[0].get("message", {}).get("content", "").strip() if choices else ""
        return {
            "answer": answer,
            "latency_ms": latency_ms,
            "model": data.get("model", model_name),
        }

    def prewarm(self) -> dict[str, Any]:
        """Keep the local model warm in memory before going on stage."""
        kind, base_url, model_name = self._resolve_target()
        started = time.perf_counter()

        if kind == "ollama":
            resp = httpx.post(
                f"{base_url}/api/generate",
                json={"model": model_name, "prompt": "", "keep_alive": -1},
                timeout=120.0,
            )
            resp.raise_for_status()
        else:
            self._post_completion(
                base_url,
                {
                    "model": model_name,
                    "messages": [{"role": "user", "content": "OK"}],
                    "max_tokens": 1,
                    "reasoning_effort": "none",
                },
            )

        latency_ms = int((time.perf_counter() - started) * 1000)
        return {"status": "warmed", "server": kind, "model": model_name, "latency_ms": latency_ms}


qa_engine = LocalQAEngine()
