# Cititor RO 0.6.2 integration

Based on dev c64f8b9 and feat/extension-player d72b13c. The player already includes
the screenshot reader, frontend and NLP bridge. The separate STT patch and local
Rost features are included here.

| PR | Included work |
| --- | --- |
| #1, #3 | Shared rules and plan from dev |
| #2 | Capture queue, model client, offscreen reader, keyboard controls |
| #4 | Popup, player and accessible PDF interface |
| #5 | FastAPI, Piper, local Q&A and image handling |
| #6 | Normalization, disambiguation, moderation and evaluation |
| #7 bf6d8da | In-memory PyAV decoding, two-minute limit and Whisper prompt |
| #8 22d6c16 | NLP bridge, warmup, numbers and legal text |
| #9 d72b13c | Player, PDF.js, microphone questions and spoken answers |

## Development

Use Python 3.11 and Node 22 or newer. In a virtual environment run

    python -m pip install -r backend/requirements.txt -r nlp/requirements.txt -r backend/requirements-stt.txt

Place the Mihai ONNX file and its JSON config in backend/models. Put optional Whisper Small
files in backend/models/whisper-small. A local Gemma 4 E4B server with the projection model
should expose /v1/models and /v1/chat/completions on 127.0.0.1 port 8082.

    python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000

For a different local inference server set LLM_BASE_URL and LLM_MODEL before launching
the API, and set its URL and model in the extension options too.

Load extension/ in developer mode. Page text changes happen in the content script.
Uncertain abbreviations use the configured local model. The reader and PDF player share a saved speech filter, enabled by default. Live changes to website text have separate site and global controls. Long documents are summarized in sections. Page descriptions use /api/ask with question and image_base64.
The older Rost overview payload remains accepted. Microphone questions use /api/transcribe and submit automatically. Audio files allow reviewing the transcript before submission. To serve the test pages run

    python -m http.server 8765 --bind 127.0.0.1 --directory demo

## Checks

    node --test tests/*.test.js
    node tests/rost/cases.mjs
    node tests/rost/fallback.mjs
    node tests/rost/moderation.mjs
    python -m unittest nlp.test_nlp
    python backend/test_api.py

For simulations install Playwright and its Chromium headless shell. Run

    python tests/rost/automatic.py
    python tests/rost/reader.py

Set ROST_LIVE_AI=1 to exercise local vision, speech and Q&A.
Set ROST_TEST_STT=1 to submit a Piper-generated question to Whisper.
These tests simulate extension APIs. Check shortcut assignments and site
permissions separately in Edge or Chrome.

After changing the filter, run the following commands to regenerate the content script.

    python export_moderation.py .
    python tests/rost/build_live.py

The offline bundle uses tools/portable_start.py at the root as start.py,
beside runtime, engine, models and extension. Weights and runtimes stay out of Git.
