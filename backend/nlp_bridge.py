"""Bridge between FastAPI and Participant 2's nlp/normalizer.py.

When nlp/normalizer.py is present, we delegate normalization to it.
Until then, a lightweight fallback splits sentences safely and fixes legacy
Romanian diacritics (ş/ţ -> ș/ț) so the Chrome Extension can work immediately.
"""

from __future__ import annotations

import importlib
import importlib.util
import inspect
import logging
import time
import httpx
import re
from typing import Any

logger = logging.getLogger(__name__)

# Cap chunk length well below /api/speak's 5,000-character limit.
MAX_CHUNK_CHARS = 2_500
# The limit of /api/speak itself. Numbers can grow far beyond MAX_CHUNK_CHARS when spelled out.
MAX_SPEAK_CHARS = 5_000

# Common Romanian/Moldovan abbreviations that end with a dot and must NOT split a sentence.
NON_SPLITTING_ABBREVS = frozenset({
    "art", "alin", "cap", "nr", "pct", "lit", "obs", "ex", "fig", "tab", "cca", "dvs",
    "mun", "str", "jud", "int", "bd", "ap", "dr", "dl", "dna",
    "șos", "şos", "com", "or", "aprox",
    "etc", "vol", "pag", "p", "pr", "sec", "min", "ing", "prof", "tel",
    "acad", "univ", "fac", "conf", "lect", "asist", "hab", "mob", "bl", "et", "sc",
    "r-nul", "s.r.l", "î.s", "î.m", "d.p.d.v", "ș.a.m.d", "ş.a.m.d",
})

# Legacy cedilla characters frequently found in older Moldovan PDFs and sites.
CEDILLA_MAP = str.maketrans({"ş": "ș", "ţ": "ț", "Ş": "Ș", "Ţ": "Ț"})


def _load_nlp_module() -> tuple[Any | None, str | None]:
    """Import nlp.normalizer if present; return (module, error_message)."""
    try:
        spec = importlib.util.find_spec("nlp.normalizer")
    except ModuleNotFoundError:
        return None, None
    if spec is None:
        return None, None

    try:
        return importlib.import_module("nlp.normalizer"), None
    except Exception as exc:
        logger.warning("Failed to import nlp.normalizer; using fallback: %s", exc)
        return None, str(exc)


def get_nlp_status() -> str:
    """Report whether the real NLP module or fallback is active."""
    module, error = _load_nlp_module()
    if module is not None:
        # nlp.normalizer imports scikit-learn only when it first needs the classifier.
        if importlib.util.find_spec("sklearn") is None:
            return "limited (scikit-learn is not installed)"
        return "ready (nlp.normalizer)"
    if error:
        return f"fallback (import error: {error})"
    return "fallback"


def warmup_nlp() -> bool:
    """Train the small context classifiers now, so the first /api/prepare call is fast."""
    module, _ = _load_nlp_module()
    if module is None:
        return False
    try:
        importlib.import_module("nlp.disambiguator").warmup()
        return True
    except Exception as exc:
        logger.warning("Skipping NLP warm-up on startup: %s", exc)
        return False


def _ends_with_abbreviation(fragment: str) -> bool:
    """Return True if fragment ends with an abbreviation, initial, or list/article number."""
    stripped = fragment.rstrip()
    if not stripped:
        return False

    # Keep standalone list prefixes ('1.') and article headers ('Art. 1.', 'Capitolul I. Art. 1.') attached.
    if re.fullmatch(r"\d{1,3}\.", stripped):
        return True
    if re.fullmatch(
        r"(?:(?:capitolul|cap\.|secțiunea|sectiunea|titlul)\s+[ivxlcdm\d]+\.\s+)?"
        r"(?:art|alin|cap|nr|pct|lit)\.\s+\d+[a-z]?\.",
        stripped,
        re.IGNORECASE,
    ):
        return True

    # Strip opening punctuation so '("M.' or '„art.' is matched as a standalone token.
    last_token = stripped.rsplit(None, 1)[-1].lstrip("(\"'«„“‘[").lower()
    if not last_token.endswith("."):
        return False

    stem = last_token[:-1]
    # Single-letter initial (e.g. 'M.' in 'M. Eminescu' or legacy 'Ş.').
    if len(stem) == 1 and stem.isalpha():
        return True
    return stem in NON_SPLITTING_ABBREVS


def _split_long_sentence(sentence: str, max_chars: int = MAX_CHUNK_CHARS) -> list[str]:
    """Break oversized unpunctuated chunks on whitespace so /api/speak never hits 422."""
    remaining = sentence.strip()
    if len(remaining) <= max_chars:
        return [remaining] if remaining else []

    parts: list[str] = []
    while len(remaining) > max_chars:
        cut = remaining.rfind(" ", 0, max_chars + 1)
        if cut <= 0:
            cut = max_chars
        parts.append(remaining[:cut].strip())
        remaining = remaining[cut:].strip()
    if remaining:
        parts.append(remaining)
    return parts


def _split_paragraph(paragraph: str) -> list[str]:
    """Split one paragraph into sentences without breaking abbreviations, ellipsis, or URLs."""
    cleaned = re.sub(r"\s+", " ", paragraph).strip()
    if not cleaned:
        return []

    # Split on sentence-ending punctuation (optionally followed by a closing quote/bracket),
    # while never splitting on ellipsis ('...') or decimals/URLs.
    tokens = re.split(
        r"(?<!\.\.)(?<=[.!?])\s+|(?<!\.\.\.[”\"'»)\]])(?<=[.!?][\"'”»)\]])\s+",
        cleaned,
    )
    sentences: list[str] = []

    for token in tokens:
        if sentences and _ends_with_abbreviation(sentences[-1]):
            sentences[-1] = f"{sentences[-1]} {token}"
        else:
            sentences.append(token)

    result: list[str] = []
    for sentence in sentences:
        result.extend(_split_long_sentence(sentence))
    return result


def split_sentences(raw_text: str) -> list[str]:
    """Split text into sentence chunks while preserving blank-line paragraph breaks."""
    paragraphs = re.split(r"\n\s*\n+", raw_text.strip())
    sentences: list[str] = []
    for paragraph in paragraphs:
        sentences.extend(_split_paragraph(paragraph))
    return sentences


def _fallback_normalize(sentence: str) -> tuple[str, list[dict[str, str]]]:
    """Minimal safe normalization used before nlp/normalizer.py is connected."""
    fixed = sentence.translate(CEDILLA_MAP)
    changes: list[dict[str, str]] = []
    if fixed != sentence:
        changes.append({"from": "ş/ţ", "to": "ș/ț", "source": "rule"})
    return fixed, changes


def _accepts_filter_kwarg(fn: Any) -> bool:
    """Return True if fn accepts a 'filter_bad_words' keyword argument."""
    try:
        params = inspect.signature(fn).parameters.values()
    except (TypeError, ValueError):
        return False
    return any(
        p.name == "filter_bad_words" or p.kind == inspect.Parameter.VAR_KEYWORD
        for p in params
    )


class GemmaFallback:
    """One shared budget across sentences, including recursive splits."""
    def __init__(self):
        self.calls = 0
        self.offline = False
        self.deadline = time.monotonic() + 22

    def __call__(self, left, word, right, options):
        from backend.qa_engine import qa_engine
        remaining = self.deadline - time.monotonic()
        if self.offline or self.calls >= 8 or remaining <= 0:
            return None
        self.calls += 1
        try:
            return qa_engine.choose(left, word, right, options, min(remaining, 8))
        except (httpx.HTTPError, OSError, ValueError, KeyError, IndexError, TypeError, RuntimeError, AttributeError):
            self.offline = True
            return None


def _call_external_normalizer(
    module: Any, sentence: str, filter_bad_words: bool, mode="mark", fallback=None
) -> tuple[str, list[dict[str, str]]]:
    """Call Participant 2's normalizer supporting either normalize_text() or normalize()."""
    fn = getattr(module, "normalize_text", None) or getattr(module, "normalize", None)
    if fn is None:
        return _fallback_normalize(sentence)

    if _accepts_filter_kwarg(fn):
        options = {"filter_bad_words": filter_bad_words}
        if "assist" in inspect.signature(fn).parameters:
            options["assist"] = True
            options.update(mode=mode, fallback=fallback)
        result = fn(sentence, **options)
    else:
        result = fn(sentence)

    if isinstance(result, dict):
        return str(result.get("normalized", sentence)), list(result.get("changes", []))
    if isinstance(result, tuple) and len(result) == 2:
        return str(result[0]), list(result[1])
    return str(result), []


def _normalize_sentence(
    module: Any | None, sentence: str, filter_bad_words: bool, mode="mark", fallback=None
) -> tuple[str, list[dict[str, str]]]:
    """Normalize one sentence, using the simple fallback if the NLP module fails."""
    if module is None:
        return _fallback_normalize(sentence)
    try:
        return _call_external_normalizer(module, sentence, filter_bad_words, mode, fallback)
    except Exception as exc:
        logger.warning("External normalizer failed on a sentence; using fallback: %s", exc)
        return _fallback_normalize(sentence)


def _prepare_sentence(
    module: Any | None, sentence: str, filter_bad_words: bool, mode="mark", fallback=None
) -> list[dict[str, Any]]:
    """Normalize one sentence, halving it until every part is short enough for /api/speak."""
    normalized, changes = _normalize_sentence(module, sentence, filter_bad_words, mode, fallback)
    if len(normalized) <= MAX_SPEAK_CHARS or len(sentence) < 2:
        return [{"original": sentence, "normalized": normalized, "changes": changes}]

    parts: list[dict[str, Any]] = []
    for half in _split_long_sentence(sentence, max_chars=len(sentence) // 2):
        parts.extend(_prepare_sentence(module, half, filter_bad_words, mode, fallback))
    return parts


def prepare_chunks(raw_text: str, filter_bad_words: bool = True, *, mode="mark", fallback=None) -> list[dict[str, Any]]:
    """Split raw_text into sentence chunks and normalize each chunk per API contract."""
    nlp_module, _ = _load_nlp_module()
    chunks: list[dict[str, Any]] = []
    for sentence in split_sentences(raw_text):
        for part in _prepare_sentence(nlp_module, sentence, filter_bad_words, mode, fallback):
            if part["normalized"].strip():
                chunks.append({"id": len(chunks), **part})
    return chunks
