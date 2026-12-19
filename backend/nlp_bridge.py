"""Bridge between FastAPI and Participant 2's nlp/normalizer.py.

When nlp/normalizer.py is present, we delegate normalization to it.
Until then, a lightweight fallback splits sentences safely and fixes legacy
Romanian diacritics (ş/ţ -> ș/ț) so the Chrome Extension can work immediately.
"""

from __future__ import annotations

import importlib
import importlib.util
import logging
import re
from typing import Any

logger = logging.getLogger(__name__)

# Common Romanian/Moldovan abbreviations that end with a dot and must NOT split a sentence.
NON_SPLITTING_ABBREVS = frozenset({
    "art", "alin", "cap", "nr", "mun", "str", "bd", "ap", "dr", "dl", "dna",
    "etc", "vol", "pag", "p", "pr", "sec", "min", "ing", "prof", "tel",
    "r-nul", "s.r.l", "î.s", "d.p.d.v", "ș.a.m.d", "ş.a.m.d",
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
        return "ready (nlp.normalizer)"
    if error:
        return f"fallback (import error: {error})"
    return "fallback"


def _ends_with_abbreviation(fragment: str) -> bool:
    """Return True if fragment ends with an abbreviation, initial, or list/article number."""
    stripped = fragment.rstrip()
    if not stripped:
        return False

    # Keep standalone list prefixes ('1.') and article headers ('Art. 1.') attached to their body.
    if re.fullmatch(r"\d{1,3}\.", stripped):
        return True
    if re.fullmatch(r"(?:art|alin|cap|nr|pct)\.\s+\d+[a-z]?\.", stripped, re.IGNORECASE):
        return True

    # Strip opening punctuation so '("M.' or '„art.' is matched as a standalone token.
    last_token = stripped.rsplit(None, 1)[-1].lstrip("(\"'«„[").lower()
    if not last_token.endswith("."):
        return False

    stem = last_token[:-1]
    # Single-letter initial (e.g. 'M.' in 'M. Eminescu' or legacy 'Ş.').
    if len(stem) == 1 and stem.isalpha():
        return True
    return stem in NON_SPLITTING_ABBREVS


def _split_paragraph(paragraph: str) -> list[str]:
    """Split one paragraph into sentences without breaking abbreviations or URLs."""
    cleaned = re.sub(r"\s+", " ", paragraph).strip()
    if not cleaned:
        return []

    # Split on sentence-ending punctuation followed by whitespace (not decimals or URLs).
    tokens = re.split(r"(?<=[.!?])\s+", cleaned)
    sentences: list[str] = []

    for token in tokens:
        if sentences and _ends_with_abbreviation(sentences[-1]):
            sentences[-1] = f"{sentences[-1]} {token}"
        else:
            sentences.append(token)

    return [s.strip() for s in sentences if s.strip()]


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


def _call_external_normalizer(
    module: Any, sentence: str, filter_bad_words: bool
) -> tuple[str, list[dict[str, str]]]:
    """Call Participant 2's normalizer supporting either normalize_text() or normalize()."""
    fn = getattr(module, "normalize_text", None) or getattr(module, "normalize", None)
    if fn is None:
        return _fallback_normalize(sentence)

    try:
        result = fn(sentence, filter_bad_words=filter_bad_words)
    except TypeError:
        result = fn(sentence)

    if isinstance(result, dict):
        return str(result.get("normalized", sentence)), list(result.get("changes", []))
    if isinstance(result, tuple) and len(result) == 2:
        return str(result[0]), list(result[1])
    return str(result), []


def prepare_chunks(raw_text: str, filter_bad_words: bool = True) -> list[dict[str, Any]]:
    """Split raw_text into sentence chunks and normalize each chunk per API contract."""
    nlp_module, _ = _load_nlp_module()
    sentences = split_sentences(raw_text)
    chunks: list[dict[str, Any]] = []

    for idx, sentence in enumerate(sentences):
        if nlp_module is not None:
            try:
                normalized, changes = _call_external_normalizer(
                    nlp_module, sentence, filter_bad_words
                )
            except Exception as exc:
                logger.warning("External normalizer failed on chunk %d; using fallback: %s", idx, exc)
                normalized, changes = _fallback_normalize(sentence)
        else:
            normalized, changes = _fallback_normalize(sentence)

        chunks.append(
            {
                "id": idx,
                "original": sentence,
                "normalized": normalized,
                "changes": changes,
            }
        )

    return chunks
