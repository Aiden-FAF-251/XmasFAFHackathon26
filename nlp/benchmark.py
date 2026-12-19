"""Run with python -m nlp.benchmark from the project root."""
import argparse
import csv
from unittest.mock import patch
import json
import math
import statistics
import sys
from pathlib import Path
from time import perf_counter_ns

import psutil

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from nlp import disambiguator, normalize, prepare
from nlp.resources import LOCAL
from nlp.resources import DATA, ROOT
from nlp.disambiguator import CLASSES, corpus, train, warmup


def load_cases(path):
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    if isinstance(data, dict):
        data = data.get("cases", data.get("tests", data.get("examples")))
    if not isinstance(data, list) or not data:
        raise ValueError("Expected a nonempty list of test cases")
    for row in data:
        text = row.get("text", row.get("input", row.get("original")))
        gold = row.get("expected", row.get("normalized", row.get("output")))
        if not isinstance(text, str) or not isinstance(gold, str):
            raise ValueError("Each case needs text and expected strings")
        flag = row.get("hard_negative", row.get("is_hard_negative"))
        negative = flag if flag is not None else text == gold
        if negative and text != gold:
            raise ValueError("Use a separate unchanged snippet for each hard negative")
        yield text, gold, negative


def contextual(text):
    return " ".join(c["normalized"] for c in prepare(text)["chunks"])


def measure(name, run, cases, repeat):
    durations = []
    errors = []
    negatives = false_edits = 0
    process = psutil.Process()
    rss = process.memory_info().rss
    for i, (text, gold, negative) in enumerate(cases):
        for _ in range(repeat):
            start = perf_counter_ns()
            pred = run(text)
            durations.append((perf_counter_ns() - start) / 1e6)
        rss = max(rss, process.memory_info().rss)
        negatives += int(negative)
        if pred != gold:
            false_edits += int(negative)
            errors.append({"index": i, "expected": gold, "actual": pred})
    correct = len(cases) - len(errors)
    return dict(name=name, correct=correct, total=len(cases), accuracy=100*correct/len(cases),
                negatives=negatives, false_edits=false_edits,
                fer=100*false_edits/negatives if negatives else None,
                median_ms=statistics.median(durations),
                p95_ms=sorted(durations)[math.ceil(0.95*len(durations))-1],
                rss_mib=rss/2**20, errors=errors)


def table(results):
    lines = ["| Input to TTS | Exact match | FER | Median ms | p95 ms | RSS MiB |",
             "|---|---:|---:|---:|---:|---:|"]
    for r in results:
        fer = "n/a" if r["fer"] is None else f"{r['fer']:.2f}% ({r['false_edits']}/{r['negatives']})"
        lines.append(f"| {r['name']} | {r['accuracy']:.2f}% ({r['correct']}/{r['total']}) | {fer} | "
                     f"{r['median_ms']:.3f} | {r['p95_ms']:.3f} | {r['rss_mib']:.1f} |")
    return "\n".join(lines)


def held_out():
    # Revision-based split. A form shared by two families counts once per task.
    results = []
    for key in CLASSES:
        rows = [(x, y) for x, y, test in corpus() if test and y in CLASSES[key]]
        if rows:
            inputs, labels = zip(*rows)
            predictions = train(key).predict(inputs)
            hits = sum(int(a == b) for a, b in zip(predictions, labels))
            results.append((key, hits, len(rows)))
    return results


def audit_usage(cases):
    # Separate pass, so tracing never affects the published latency.
    with patch.object(disambiguator, "classify", wraps=disambiguator.classify) as model:
        outputs = [contextual(text) for text, _, _ in cases]
        calls = model.call_count
    with patch.object(disambiguator, "classify", return_value=None):
        baseline = [contextual(text) for text, _, _ in cases]
    changed = sum(a != b for a, b in zip(outputs, baseline))
    correct = sum(b == gold for b, (_, gold, _) in zip(baseline, cases))
    return dict(model_calls=calls, changed_rows=changed, rules_only_correct=correct)


def audit_selector():
    # Supply the family and two context windows, just as the selector expects.
    with (LOCAL / "contexts.tsv").open(encoding="utf8", newline="") as f:
        rows = [(k, l, r, y) for rev, y, l, r in csv.reader(f, delimiter="\t")
                if int(rev) % 5 == 0 for k in CLASSES if y in CLASSES[k]]
    with patch.object(disambiguator, "classify", return_value=None):
        rules = [disambiguator.resolve(k, l, r) for k, l, r, y in rows]
    with patch.object(disambiguator, "classify", wraps=disambiguator.classify) as model:
        hybrid = [disambiguator.resolve(k, l, r) for k, l, r, y in rows]
        calls = model.call_count
    gold = [y for k, l, r, y in rows]
    correct = sum(a == b for a, b in zip(rules, gold))
    hits = sum(a == b for a, b in zip(hybrid, gold))
    return (f"Known-family selector on Wikipedia, {len(rows)} decisions. "
            f"Rules alone {correct} correct, with model {hits} correct. "
            f"Calls {calls}, abstentions overall {hybrid.count(None)}. "
            "This excludes detection, guards and sentence splitting.")


def main():
    parser = argparse.ArgumentParser()
    default = DATA / "test_dataset.json"
    parser.add_argument("dataset", type=Path, nargs="?", default=default if default.exists() else ROOT/"local_dev.json")
    parser.add_argument("--repeat", type=int, default=5)
    parser.add_argument("--output", type=Path, default=ROOT/"results")
    args = parser.parse_args()
    if not args.dataset.exists() or args.repeat < 1:
        parser.error("Supply a valid dataset and a positive repeat count. See nlp/README.md")
    cases = list(load_cases(args.dataset))
    results = [measure("Raw", lambda t: t, cases, args.repeat),
               measure("Dictionary", lambda t: normalize(t, simple=True)["normalized"], cases, args.repeat)]
    start = perf_counter_ns()
    warmup()
    startup = (perf_counter_ns()-start)/1e6
    results.append(measure("Rules + classifier", contextual, cases, args.repeat))
    report = f"Dataset {args.dataset.name} · model warmup {startup:.0f} ms · {args.repeat} repeats\n\n"
    report += table(results) + "\n\nText only. RSS includes the Python process. FER covers unchanged cases.\n"
    usage = audit_usage(cases)
    results[-1].update(usage)
    report += (f"\nClassifier calls per pass {usage['model_calls']}, "
               f"changed rows {usage['changed_rows']}, "
               f"rules alone {usage['rules_only_correct']}/{len(cases)} correct.\n")
    report += "\n" + audit_selector() + "\n"
    checks = held_out()
    hits = sum(x[1] for x in checks)
    total = sum(x[2] for x in checks)
    if total:
        report += f"\nWikipedia held-out classifier only (top 1) — {hits}/{total} ({100*hits/total:.2f}%)\n\n"
        report += "\n".join(f"- {key} {n}/{size}" for key, n, size in checks) + "\n"
    print(report)
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output/"benchmark.md").write_text(report, encoding="utf8")
    (args.output/"metrics.json").write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf8")


if __name__ == "__main__":
    main()
