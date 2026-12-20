"""One small TF-IDF/logistic classifier per family, trained locally on first use."""
import csv
import re
from functools import lru_cache

from .resources import LOCAL, DATA, load, logistic_regression, modern, read

CLASSES = load("classes.json")
HINTS = load("hints.json")


def load_extra():
    """Optional team file: {"dr.": [{"left": "...", "right": "...", "label": "doctor"}]}"""
    name = "ambiguous_rules.json"
    if not (DATA / name).exists() or not read(name).strip():
        return {}
    return load(name)


EXTRA = load_extra()


def features(left, right):
    result = []
    for side, text in (("L", left), ("R", right)):
        words = re.findall(r"\w+|[,;:()]", modern(text))
        if side == "L":
            words.reverse()
        for i, word in enumerate(words[:4]):
            shape = "digit" if word.isdigit() else "name" if word.istitle() else "other"
            result.extend([f"{side}{i}:{word.lower()}", f"{side}{i}:{shape}"])
    return " ".join(result) or "empty"


@lru_cache(maxsize=1)
def corpus():
    with (LOCAL / "contexts.tsv").open(encoding="utf8", newline="") as f:
        return [(features(l, r), label, int(rev) % 5 == 0)
                for rev, label, l, r in csv.reader(f, delimiter="\t")]


@lru_cache(maxsize=32)
def train(key):
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.pipeline import make_pipeline

    pairs = [(x, y) for x, y, held_out in corpus() if not held_out and y in CLASSES[key]]
    examples = EXTRA.get(key, []) if isinstance(EXTRA, dict) else []
    for row in examples:
        if isinstance(row, dict) and row.get("label") in CLASSES[key] and "left" in row and "right" in row:
            pairs.append((features(row["left"], row["right"]), row["label"]))
    inputs, labels = zip(*pairs)
    classifier = make_pipeline(
        TfidfVectorizer(tokenizer=str.split, token_pattern=None, lowercase=False),
        logistic_regression(5, class_weight="balanced", solver="lbfgs", max_iter=200),
    )
    return classifier.fit(inputs, labels)


def warmup():
    for key in CLASSES:
        train(key)


def grammatical(key, left, right):
    """Use explicit syntax for unambiguous readings before the statistical fallback."""
    genitive = re.search(r"\b(?:prim[ăa]ri(?:a|ei)|centrul|guvernul|al|ale|a|baza|conform|potrivit|prevederile|dinaintea)$", left, re.I)
    number = re.match(r"\(?\d", right)
    roman = re.match(r"(?:al |a )?[IVXLCDM]+\b", right)
    # "IV, V" is a list, but in "IV, M. Ion" the second letter is an initial.
    many = re.match(r"(?:\d+|[IVXLCDM]+)\s*(?:,|[șs]i\b|[-–])\s*(?:\d|(?![A-Z]\.\s*[A-Z])[IVXLCDM]+\b)", right)
    if key == "art." and (number or roman):
        # PLAN.md explicitly specifies "Conform articolul unu" in the API example.
        if many:
            return "articolele"
        return "articolului" if genitive and not left.lower().endswith("conform") else "articolul"
    if key == "dr.":
        if re.search(r"\b(?:la|spre|partea|din|pe)$", left, re.I) and not right[:1].isupper():
            return "dreapta"
        if right[:1].isupper():
            return "doctor"
    if key in ("sec.", "s.") and roman:
        return "secolul"
    if key == "nr." and number:
        return "numerele" if many else "numărul"
    if key in ("mun.", "str.") and right[:1].isupper():
        if key == "mun.":
            return "municipiului" if genitive else "municipiul"
        return "străzii" if genitive else "strada"
    return None


def resolve(key, left, right):
    left, right = modern(left.rstrip()), modern(right.lstrip())
    if key == "art." and re.match(r"modern[ăe]\b", right, re.I):
        return None
    result = grammatical(key, left, right)
    if result:
        return result
    if re.search(r"\d$", left):
        if key == "m." and re.match(r"(?:de )?(?:lei|euro|dolari)\b", right, re.I):
            return "milioane"
        if key in HINTS["after_number"]:
            return HINTS["after_number"][key]
    if re.match(r"(?:(?:al |a )?[IVXLCDM]+\b|\d)", right):
        if key in HINTS["before_number"]:
            return HINTS["before_number"][key]
    if right[:1].isupper() and key in HINTS["before_name"]:
        return HINTS["before_name"][key]
    return classify(key, left, right)


def classify(key, left, right):
    model = train(key)
    probs = model.predict_proba([features(left, right)])[0]
    # Low confidence should not generate a plausible but unsupported replacement.
    if max(probs) < 0.48:
        return None
    return str(model.classes_[probs.argmax()])
