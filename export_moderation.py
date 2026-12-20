"""Compile the existing RO/RU/EN classifier's finite candidate set for offline use."""
from pathlib import Path
import json, sys

sys.path.insert(0, str(Path(sys.argv[1]).resolve()))
from nlp.moderation import vocabulary, fold
from nlp.resources import read

accepted = set(vocabulary())
accepted.update(fold(w) for w in read("bad_words.txt").splitlines() if w and not w.startswith("#"))
out = Path(__file__).parent/'extension'/'terms.mjs'
out.write_text("// Compiled from the local RO/RU/EN filter (export_moderation.py).\nexport const terms = new Set(" +
               json.dumps(sorted(accepted), ensure_ascii=False) + ");\n", encoding="utf8")
print(len(accepted), "accepted forms")
