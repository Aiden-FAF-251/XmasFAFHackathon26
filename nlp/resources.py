import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = ROOT.parent / "data"
LOCAL = ROOT / "resources"


def read(name):
    # A teammate's file replaces its local starter, even when intentionally empty.
    path = DATA / name
    if not path.exists():
        path = LOCAL / name
    return path.read_text(encoding="utf-8-sig")


def load(name):
    return json.loads(read(name))


def abbreviations():
    entries = load("abbreviations.json")
    if isinstance(entries, dict) and "abbreviations" in entries:
        entries = entries["abbreviations"]
    if isinstance(entries, list):
        return {item["abbr"]: item["expansion"] for item in entries}
    return entries


def modern(text):
    return text.translate(str.maketrans("şţŞŢ", "șțȘȚ"))
