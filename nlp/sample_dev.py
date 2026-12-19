"""Build a local interim evaluation from Moldova-RoTN-v2 dev. No model is called."""
import json
import re
import sys
from collections import Counter
from pathlib import Path


def sample(path):
    counts = Counter()
    selected = []
    seen = set()
    for line in path.open(encoding="utf8"):
        row = json.loads(line)
        if row["split"] != "dev" or row["kind"] not in ("guard", "silver"):
            continue
        span = row["spans"][0]
        guard = row["kind"] == "guard"
        key = span["key"]
        if row["doc"] in seen or counts[key] >= (3 if guard else 5):
            continue
        if guard:
            # Only the annotated protected span has a reliable KEEP label.
            text = expected = span["before"]
        else:
            text = row["text"]
            if re.search(r"\d|[şţŞŢ]", text) or len(text) > 240:
                continue  # no number or diacritic labels in this corpus
            a, b = span["start"], span["end"]
            assert text[a:b] == span["before"]
            expected = text[:a] + span["after"] + (" " if span["glued"] else "") + text[b:]
        if any(item["text"] == text for item in selected):
            continue
        seen.add(row["doc"])
        counts[key] += 1
        selected.append(dict(text=text, expected=expected, hard_negative=guard,
                             source=row["source"], id=row["id"], key=key))
    return selected


if __name__ == "__main__":
    output = Path(__file__).with_name("local_dev.json")
    data = sample(Path(sys.argv[1]))
    output.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf8")
    print(len(data), Counter(x["key"] for x in data))
