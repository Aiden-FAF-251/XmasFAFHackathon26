# Sovereign Romanian AI Reader — Agent Rules

Offline Romanian/Moldovan text normalizer, TTS reader, and Q&A assistant running 100% locally on an ordinary laptop (Hackathon: *Sovereign AI on a budget*).

## 1. Critical Rules (Always Follow First)

### Git & Commit Pace (Work Like a Human Engineer)
- **Branching:** Always branch from and merge/push work into `dev`. NEVER commit or push directly to `main` — `main` is strictly reserved for the final, working release version.
- **Never spam commits.** Do NOT create a commit after every small file edit or every few seconds.
- Group related changes into **one logical commit per completed, tested feature or bugfix** (e.g., `feat: add Romanian number-to-words rule`, `fix: handle missing PDF outline`).
- **Verify before committing:** run the affected script/endpoint first so broken code never enters Git.
- **Ask before committing/pushing** unless the user explicitly tells you to commit now.
- **Never commit** model weights (`.onnx`, `.gguf`, `.bin`, `.pt`), `venv/`, `node_modules/`, `.env`, or large audio files.

### Simple, Student-Friendly Code (No Over-Engineering)
- Write **plain, readable code** that a beginner student can read in 1 minute and explain live to a jury.
- **Always choose the simpler implementation:** if a plain function, loop, or `if/else` solves the problem cleanly, NEVER replace it with clever one-liners, heavy OOP hierarchies, factories, decorators, or complex abstractions.
- Keep functions small (target under 35 lines) with clear, descriptive names (`raw_text`, `normalized_text`, `audio_chunks`).
- Avoid adding new packages when Python/JS standard libraries already solve the task.

### Clear Comments & Code Understanding
- Add short, helpful comments explaining **why** tricky logic works — especially for regex patterns, Romanian diacritic/abbreviation rules, classifier logic, audio chunking, and Chrome extension message passing.
- Skip obvious comments like `# increment counter`.
- After writing or editing code, give the developer a brief, plain-language summary of **what changed and how the data flows** so they fully understand the code.

### Hackathon Compliance (Sovereign AI on a Budget)
- **100% local & offline:** NEVER call external cloud AI/TTS APIs (OpenAI, Anthropic, Gemini API, ElevenLabs, Google Cloud TTS) or require remote cloud GPUs.
- **No distillation from closed models:** NEVER generate training or benchmark data from closed-model outputs. Use only open Moldovan/Romanian sources (`legis.md`, Wikipedia, news, manual curation).
- **Lightweight first:** Favor rules + small CPU-friendly local models over heavy cloud or GPU-dependent pipelines.

## 2. Team Boundaries (Avoid Merge Conflicts)

Each teammate owns one top-level directory. **Only modify files in the directory relevant to your current task** unless explicitly asked:
- `backend/` — FastAPI server (`/api/prepare`, `/api/speak`, `/api/ask`), local TTS/STT wrappers, and local Q&A wrapper.
- `nlp/` — Romanian text normalizer (diacritics `ş/ţ → ș/ț`, bad-words filter, numbers/MDL, rules + context classifier for `art.`, `dr.`, `cap.`) and `benchmark.py`.
- `extension/` — Chrome Extension (Manifest V3) player UI + `pdf_reader.html` (`PDF.js`).
- `data/` — Curated JSON/TXT files (`abbreviations.json`, `ambiguous_rules.json`, `bad_words.txt`, `test_dataset.json`). Treat files here as the single source of truth; do not hardcode dictionaries inside Python/JS.

## 3. Core API Contracts (Do Not Break Without Team Agreement)
- `POST /api/prepare` — splits text into sentence chunks, applies bad-words filter + Romanian normalization, returns `{ "chunks": [{ "id", "original", "normalized", "changes" }] }`.
- `POST /api/speak` — takes one normalized sentence chunk, returns `audio/wav` from the local TTS engine.
- `POST /api/ask` — takes `{ "page_text", "question" }`, returns `{ "answer", "latency_ms", "model" }` from the local Q&A model.
