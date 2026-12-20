"""One pass over original spans. Replacements never become input for another rule."""
import re
from functools import lru_cache

from . import disambiguator as context
from .numerals import (DATE, LABELLED_PHONE, NUMBER, PHONE, PHONE_LABEL, ROMAN, TIME, needs_de, split_number,
                       spoken_date, spoken_number, spoken_phone, spoken_roman, spoken_time)
from .resources import abbreviations, modern, read, load
from . import moderation

FALLBACK = load("fallback.json")
ADDRESS = load("hints.json")["address"]
AND = "[șşs]i"  # many people type "si" without diacritics

WORDS = {modern(k).lower(): v for k, v in abbreviations().items()}
BAD = [w.strip() for w in read("bad_words.txt").splitlines() if w.strip() and not w.startswith("#")]
MAX_CHUNK_CHARS = 2500  # /api/speak accepts 5,000 and numbers get longer when spelled out
OCTET = r"(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)"
IPV4 = rf"{OCTET}(?:\.{OCTET}){{3}}(?!\.?\d)"
# "1.000.000" is a number, unlike the version "1.2.3" or the address "192.168.100.200".
THOUSANDS = rf"(?!{IPV4})\d{{1,3}}(?:\.\d{{3}})+(?!\.?\d)"
# Keep trailing sentence punctuation outside URLs. Domain matching requires a real suffix
# so that glued forms like str.Ion and art.3 remain visible.
# A domain is only tried from its first character, or long dotted text takes quadratic time.
GUARD = (
    r"(?i:(?:https?://|www\.)[^\s<>]*[^\s<>.,;:!?)]"
    r"|(?<![\w.-])(?:[\w-]+\.)+(?:md|ro|org|net|com|eu|gov|ru|edu|io|pdf|docx?|xlsx?|zip)\b(?:/[^\s]*[^\s.,;:!?])?"
    r"|v\d+(?:\.\d+)+|(?!" + THOUSANDS + r")\d+(?:\.\d+){2,}(?!\d|\.\d|\s*(?:MDL|EUR|USD)\b)"
    r"|\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|μg|kg|g|ml|ug|mmol|ui)(?:/(?:ml|kg|l|zi))?\b)"
    r"|(?:[A-ZĂÂÎȘȚŞŢ]\.){2,}"
    r"|(?!(?:R\.\s+Moldova\b))[A-ZĂÂÎȘȚŞŢ]\.(?=\s*[A-ZĂÂÎȘȚŞŢ])"
)


def choices(words):
    return "|".join(re.escape(w) for w in sorted(words, key=len, reverse=True)) or r"(?!)"


def with_old_diacritics(words):
    """Old sites and PDFs still write ş/ţ (cedilla) instead of ș/ț (comma)."""
    return set(words) | {w.replace("ș", "ş").replace("ț", "ţ") for w in words}


@lru_cache(maxsize=4)
def scanner(simple=False, filter_bad_words=True, assist=False):
    keys = with_old_diacritics(set(WORDS) | set(context.CLASSES))
    rules = {}
    if not simple:
        rules["contact"] = r"(?i:(?<![\w.+-])[\w.+-]+@[\w.-]+\.[a-z]{2,})"
        rules["phone"] = rf"(?i:(?<![\w+])(?:{LABELLED_PHONE}|{PHONE}))"
        rules["time"] = rf"(?i:(?<![\w:.,]){TIME})"
        # "bl. 5" and "sc. A" are parts of an address; alone, "sc." may also mean a school.
        rules["address"] = rf"(?i:(?<!\w)(?:{choices(ADDRESS)}))(?=[ \t]*(?:\d|[A-Z](?![\w.])))"
        rules["amount"] = rf"(?i:(?<!\w){NUMBER}[ \t]*(?:MDL|EUR|USD)\b)"
        rules["date"] = rf"(?<!\w){DATE}(?!\w)"
        known = [k for k in keys if k.count(".") > 1]
        rules["known"] = rf"(?i:(?<!\w)(?:{choices(known)}))(?!\w)"
        rules["guard"] = rf"(?<!\w)(?:{GUARD})"
        if filter_bad_words:
            rules["bad"] = rf"(?i:\b(?:{choices(with_old_diacritics(BAD))})\b)"
        if assist:
            rules["masked"] = moderation.MASKED
        rules["article"] = rf"(?i:\bart\.[ \t]*\d{{1,9}})(?!\w|\s*(?:{AND}\b|[-–,])\s*\d|\.\d)"
        rules["money"] = rf"(?i:(?<!\w)(?:MDL|USD|EUR)\s*{NUMBER}(?!\w))"
        rules["number"] = rf"(?i:(?<!\w){NUMBER}(?:[ \t]*(?:%|MDL\b|USD\b|EUR\b))?)(?!\w)"
        rules["roman"] = rf"\b{ROMAN}(?<=[IVXLCDM])\b"
    rules["abbr"] = rf"(?i:(?<!\w)(?:{choices(keys)})(?:(?<=\.)|(?!\w)))"
    if not simple:
        if assist:
            rules["candidate"] = rf"(?i:(?<!\w)(?:{choices(FALLBACK)}))(?!\w)"
        rules["legacy"] = "[şţŞŢ]"
        if assist and filter_bad_words:
            rules["token"] = moderation.TOKEN
    return re.compile("|".join(f"(?P<{k}>{v})" for k, v in rules.items()))


def limited(part):
    """Cut very long text at spaces, so that one chunk is never too long to speak."""
    while len(part) > MAX_CHUNK_CHARS:
        cut = part.rfind(" ", 0, MAX_CHUNK_CHARS + 1)
        if cut <= 0:
            cut = MAX_CHUNK_CHARS
        yield part[:cut].strip()
        part = part[cut:].strip()
    if part:
        yield part


def sentences(text):
    # Mask punctuation by offset only. Original text is retained for the UI.
    mask = list(text)
    for match in scanner(False, False, True).finditer(text):
        if match.lastgroup in ("guard", "contact", "masked", "candidate", "known", "abbr", "article", "date", "number", "money", "amount",
                               "phone", "time", "address"):
            mask[match.start():match.end()] = "x" * len(match[0])
            # A time abbreviation may also close a sentence ("10 min. Apoi ...").
            if match[0].lower() in ("min.", "sec.", "m.", "etc.") and re.match(
                r"[ \t]+[A-ZĂÂÎȘȚ]", text[match.end():match.end()+12]
            ) and (match[0].lower() == "etc." or re.search(r"\d\s*$", text[max(0,match.start()-10):match.start()])):
                mask[match.end()-1] = "."
    start = 0
    for boundary in re.finditer(r'[.!?…]+[”»")]*?(?=\s|$)|\n+', "".join(mask)):
        yield from limited(text[start:boundary.end()].strip())
        start = boundary.end()
    yield from limited(text[start:].strip())


def expand(raw, left, right, simple):
    key = modern(raw).lower()
    source = "rule"
    if simple:
        value = WORDS.get(key) or context.CLASSES[key][0]
    elif key in context.CLASSES:
        value = context.resolve(key, left[-150:], right[:150])
        source = "rule" if key in ("mun.", "str.") and value == WORDS.get(key) else "context_ai"
    elif key == "or." and re.search(r"\b(?:a|al|ale|ai|centrul|prim[ăa]ria|economiei|primarul)\s*$", left, re.I):
        value = "orașului"
    elif raw == "R." and not re.match(r"\s*Moldova\b", right):
        return raw, source
    elif raw == "R." and re.search(r"\b(?:guvernul|parlamentul|președintele|al)\s*$", left, re.I):
        value = "Republicii"
    else:
        value = WORDS.get(key)
    if not value:
        return raw, source
    is_acronym = raw.isupper() and raw.count(".") > 1  # S.R.L. is capitals, not a title
    if is_acronym:
        needs_capital = not left.strip() or left.rstrip()[-1] in ".!?…"
    else:
        needs_capital = raw.istitle() or raw == "R."
    if needs_capital:
        value = value[:1].upper() + value[1:]
    if is_acronym and left.strip() and re.fullmatch(r'\s*[”»")]*\s*', right):
        value += "."  # the last dot of the acronym also ended the sentence
    if raw.endswith(".") and right[:1].isalnum():
        value += " "
    return value, source


def replacement(match, text, simple):
    kind, raw = match.lastgroup, match[0]
    a, b = match.span()
    if kind in ("guard", "contact"):
        return raw, "rule"
    if kind == "bad":
        return "[cenzurat]", "filter"
    if kind == "legacy":
        return modern(raw), "rule"
    if kind == "date":
        return spoken_date(raw), "rule"
    if kind == "time":
        return spoken_time(raw), "rule"
    if kind == "phone":
        label = re.match(rf"(?i:{PHONE_LABEL})|", raw)[0]
        spoken_label = re.sub(r"(?i)(?<=^tel)\.", "efon", re.sub(r"(?i)(?<=^mob)\.", "il", label))
        return spoken_label + spoken_phone(raw[len(label):]), "rule"
    if kind == "address":
        value = ADDRESS[raw.lower()]
        space = " " if text[b:b+1].isalnum() else ""
        return (value.capitalize() if raw.istitle() else value) + space, "rule"
    if kind == "roman":
        # Single letters and acronyms are read as numerals only with an explicit cue.
        # The cue also covers a list, so "art. IV și V" reads both.
        cue = (r"(?i:\b(?:cap|vol|art|sec|s)\.|\b(?:(?:articol|capitol|secol|volum)(?:ul|ului|ele|elor)|al|a|clasa)\b)"
               rf"\s*(?:[IVXLCDM]+\s*(?:,|{AND}\b|[-–])\s*)*$")
        if text.strip() == raw or re.search(cue, text[max(0, a-40):a]):
            return spoken_roman(raw), "rule"
        return raw, "rule"
    if kind in ("number", "money", "amount"):
        unit = re.search(r"(?i)MDL|EUR|USD|%", raw)
        number = re.search(NUMBER, raw)[0]
        result = spoken_number(number, unit[0] if unit else "")
        whole, fraction = split_number(number)
        if not unit and not fraction and len(whole) <= 15:
            measure = re.match(r"^\s*(?:min|sec|m|vol)\.", text[b:b+12], re.I)
            if measure and needs_de(int(whole)):
                result += " de"
        return result, "rule"
    if kind == "article":
        label, source = expand(raw[:4], text[max(0,a-150):a], text[a+4:a+154], False)
        return label.rstrip() + " " + spoken_number(raw[4:].strip()), source
    return expand(raw, text[max(0,a-150):a], text[b:b+150], simple)


def assisted(match, text, simple, blocked, fallback):
    raw = match[0]
    if match.lastgroup in ("token", "masked"):
        if blocked is not None and (moderation.fold(raw) in blocked or moderation.WILDCARD.fullmatch(raw)):
            return "[cenzurat]", "moderation_ai"
        return modern(raw), "rule"
    key = modern(raw).lower()
    left, right = text[max(0, match.start()-120):match.start()], text[match.end():match.end()+120]
    if match.lastgroup == "candidate":
        if key in ("str", "mun"):
            if not right.strip() or not right.strip()[0].isupper():
                return raw, "rule"
            form = context.grammatical(key+".", left.strip(), right.strip())
            if form:
                return (form.capitalize() if raw.istitle() else form), "rule"
        if key == "jud." and (not left.strip() or re.search(r"\b(?:în|din|prin|spre|in)\s*$", left, re.I)):
            return "județul", "rule"
        choices_for_word = FALLBACK[key]
    else:
        result = replacement(match, text, simple)
        if match.lastgroup != "abbr" or key not in context.CLASSES or result[0] != raw:
            return result
        choices_for_word = context.CLASSES[key]
    if fallback:
        answer = fallback(left, raw, right, choices_for_word)
        if answer in choices_for_word:
            return (answer.capitalize() if raw.istitle() else answer), "gemma4"
    return raw, "rule"


def normalize(text, filter_bad_words=True, *, simple=False, assist=False, fallback=None, mode="mark", only_filter=False):
    changes = []
    pattern = scanner(simple, filter_bad_words, assist)
    words = [m[0] for m in pattern.finditer(text) if m.lastgroup in ("token", "masked")] if assist and filter_bad_words else []
    blocked = moderation.detect(words) if filter_bad_words else None

    def convert(match):
        if only_filter and match.lastgroup not in ("bad", "token", "masked"):
            return match[0]
        value, source = assisted(match, text, simple, blocked, fallback)
        if source in ("filter", "moderation_ai") and mode == "skip":
            value = ""
        if value != match[0]:
            changes.append({"from": match[0], "to": value, "source": source})
        return value

    normalized = pattern.sub(convert, text)
    if mode == "skip" and any(c["to"] == "" for c in changes):
        normalized = re.sub(r"[ \t]+", " ", normalized).strip()
        normalized = re.sub(r"\s+([,.;!?])", r"\1", normalized)
        normalized = re.sub(r"([:;,])[,;]+", r"\1", normalized)
        normalized = re.sub(r"(?:[:,;]\s*)?\bși(?=[.!?]?$)", "", normalized).strip()
        normalized = re.sub(r"[,;:]+(?=[.!?])", "", normalized)
        normalized = re.sub(r"^[,;:]\s*", "", normalized)
        if not re.search(r"\w", normalized):
            normalized = ""
    return {"original": text, "normalized": normalized, "changes": changes}


def filter_only(text, mode):
    return normalize(text, assist=True, mode=mode, only_filter=True)["normalized"]


def prepare(text, filter_bad_words=True, *, assist=False, fallback=None, mode="mark"):
    chunks = [{"id": i, **normalize(part, filter_bad_words, assist=assist, fallback=fallback, mode=mode)}
              for i, part in enumerate(sentences(text))]
    return {"chunks": chunks}
