"""Extract short, reversible contexts from a local Romanian Wikipedia XML dump."""
import bz2
import csv
import html
import json
import re
import sys
from collections import Counter
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parent / "resources"
classes = json.loads((ROOT / "classes.json").read_text(encoding="utf8"))
words = {word for forms in classes.values() for word in forms}
pattern = re.compile(r"\b(?:" + "|".join(sorted(words)) + r")\b", re.I)


def contexts(raw):
    for line in raw.splitlines():
        if not line or line[0] in "=|*#:<!{;" or not pattern.search(line):
            continue
        line = re.sub(r"<ref\b.*?(?:/>|</ref>)", "", html.unescape(line), flags=re.I)
        line = re.sub(r"\[\[([^][|:]+)(?:\|([^][|]+))?\]\]", lambda m: m[2] or m[1], line)
        line = " ".join(line.replace("''", "").split()).replace("ş", "ș").replace("ţ", "ț")
        for match in pattern.finditer(line):
            left = " ".join(line[:match.start()].split()[-5:])
            right = " ".join(line[match.end():].split()[:5])
            if not left or not right or re.search(r"[<>{}\[\]|=/*&]|https?", left + right):
                continue
            if len(left + right) < 130 and match[0].lower() in words:
                yield match[0].lower(), left, right


def extract(path):
    counts = Counter()
    seen = set()
    pages = 0
    with bz2.open(path, "rb") as stream:
        for _, node in ET.iterparse(stream, events=("end",)):
            if not node.tag.endswith("}page"):
                continue
            text = node.findtext("{*}revision/{*}text") or ""
            rev = node.findtext("{*}revision/{*}id")
            is_article = node.findtext("{*}ns") == "0" and node.find("{*}redirect") is None
            node.clear()
            if not is_article:
                continue
            pages += 1
            if pages > 45000:
                break
            for word, left, right in contexts(text):
                key = (left.lower(), right.lower())
                if counts[word] >= 110 or key in seen:
                    continue
                seen.add(key)
                counts[word] += 1
                yield rev, word, left, right
                break  # one sample per article
    print(counts)


if __name__ == "__main__":
    with (ROOT / "contexts.tsv").open("w", encoding="utf8", newline="") as out:
        writer = csv.writer(out, delimiter="\t", lineterminator="\n")
        writer.writerows(extract(sys.argv[1]))
