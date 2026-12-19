# Боевой план на 12 часов: Sovereign Romanian AI Reader (1 000 €)

**Идея:** Офлайн-читалка и Chrome-расширение для румынского языка в Молдове (`legis.md`, `servicii.gov.md`, новости, локальные PDF). Правильно раскрывает аббревиатуры по контексту (`art. 1 → articolul unu`, `dr. → doctor / dreapta`), защищает URL/инициалы/дозировки (`FER → 0%`), фильтрует мат, озвучивает локальным TTS, умеет перематывать по предложениям, менять скорость и кратко пересказывать страницу / отвечать на вопросы через локальную модель — **100% без интернета и зарубежных API**.

---

## 1. Архитектура и поток данных (Data Flow)

```mermaid
flowchart LR
    UI["Chrome Extension / PDF Reader\n(Play/Pause, Skip, Speed 0.5x-1.5x, Q&A)"] -->|JSON| API["Local FastAPI Server\n(localhost:8000)"]
    API -->|/api/prepare| NORM["NLP Pipeline\n0. URL/Email/Dosage Guard (FER→0%)\n1. Diacritics + Bad words\n2. Rules + Numbers/MDL\n3. Context Classifier (art./dr./cap.)"]
    NORM -->|/api/speak| TTS["Local Piper TTS (ro_RO)\nAudio WAV per sentence"]
    TTS --> UI
    API -->|/api/ask| LLM["Local Gemma 4 E4B (Ollama)\nQ&A / Summarize / Vision\n(KEEP_ALIVE=-1)"]
    LLM --> UI
```

**Стек (простой и без боли с установкой):**
- **Backend + NLP + TTS:** Python 3.11+, `FastAPI`, `uvicorn`, **TTS:** `piper-tts` (`eduardem/piper-liana-romanian` для демо + `ro_RO-mihai-medium` MIT fallback), `num2words`, `scikit-learn` (или лёгкий румынский классификатор)
- **Фаза 2 — Q&A / Summarize / Vision & STT (опц.):** `gemma4:e4b` (через `Ollama`, `OLLAMA_KEEP_ALIVE=-1` + pre-warm до выхода на сцену; `gemma4:e2b` как fallback для 8 GB RAM) + **STT (бонус):** `faster-whisper` (`small`, `int8`) для голосовых вопросов (`/api/transcribe`)
- **Frontend:** Chrome Extension (Manifest V3, чистый HTML/CSS/JS) + 1 локальная страница `pdf_reader.html` с **локально забандленным `PDF.js` (0 CDN — работает в Airplane Mode!)**

---

## 2. Структура проекта (ноль конфликтов в Git)

Каждый участник работает в **своей папке** и не ломает код других:

```text
ro-voice-sovereign/
├── backend/                  # Участник 1 — Backend + Local TTS + Q&A (+ опц. STT)
│   ├── main.py               # FastAPI: /api/prepare, /api/speak, /api/ask, /api/health (+ опц. /api/transcribe)
│   ├── tts_engine.py         # Обёртка над локальным TTS + кэш аудио
│   ├── qa_engine.py          # Локальный Q&A / Summarize / Vision (/api/ask, gemma4:e4b)
│   ├── stt_engine.py         # (Фаза 2 / бонус) faster-whisper STT (/api/transcribe)
│   └── requirements.txt
├── nlp/                      # Участник 2 — Нормализатор + Классификатор + Бенчмарк
│   ├── normalizer.py         # Guard (FER→0%), диакритики, мат, числа/MDL, правила + контекст
│   ├── disambiguator.py      # Контекстный классификатор для спорных (art., dr., cap.)
│   └── benchmark.py          # Авто-прогон датасета: точность, FER %, мс, RAM
├── extension/                # Участник 3 (JS-логика) + Участник 4 (OpenCode: HTML/CSS UI)
│   ├── manifest.json         # Manifest V3 (У3)
│   ├── popup.js / content.js # Забор текста, аудио-очередь, Skip/Speed, API-запросы (У3)
│   ├── pdf_engine.js         # Локальный PDF.js (0 CDN): страницы, главы, счётчик (У3)
│   ├── popup.html / styles.css # Вёрстка плеера, «Было → Стало», форма Q&A (У4)
│   └── pdf_reader.html       # Вёрстка страницы PDF-читалки (У4)
├── data/                     # Участник 4 (OpenCode) — словари, датасет, презентация
│   ├── abbreviations.json    # Словарь однозначных молдавских/румынских сокращений
│   ├── ambiguous_rules.json  # Примеры и классы для спорных сокращений (art., dr., cap.)
│   ├── bad_words.txt         # Список нецензурных слов (RO / RU)
│   ├── test_dataset.json     # 50-80 реальных фраз (legis.md, новости, адреса) для бенчмарка
│   └── pitch_deck/           # Слайды, цифры экономики и сценарий 5-минутного демо
└── README.md                 # Запуск одной командой
```

---

## 3. Контракты API (договориться в первые 20 минут!)

Чтобы фронтенд, бэкенд и NLP работали **параллельно с 1-го часа**, зафиксируйте 3 JSON-контракта:

### 1) `POST /api/prepare` — разбить текст на предложения + нормализовать
**Request:**
```json
{ "text": "Conform art. 1, mun. Chișinău alocă 500 MDL.", "filter_bad_words": true }
```
**Response:**
```json
{
  "chunks": [
    {
      "id": 0,
      "original": "Conform art. 1, mun. Chișinău alocă 500 MDL.",
      "normalized": "Conform articolul unu, municipiul Chișinău alocă cinci sute de lei moldovenești.",
      "changes": [
        { "from": "art. 1", "to": "articolul unu", "source": "context_ai" },
        { "from": "mun.", "to": "municipiul", "source": "rule" },
        { "from": "500 MDL", "to": "cinci sute de lei moldovenești", "source": "rule" }
      ]
    }
  ]
}
```

### 2) `POST /api/speak` — озвучить 1 предложение (чанк)
**Request:** `{ "text": "Conform articolul unu, municipiul Chișinău..." }`  
**Response:** бинарный `audio/wav` (или `audio/mpeg`).  
*Почему по 1 предложению:* аудио начинает играть через ~0.2 сек, а кнопки **Skip / Rewind** мгновенно перескакивают между `chunks[i-1]` и `chunks[i+1]`.

### 3) `POST /api/ask` — Q&A и краткий пересказ страницы (Фаза 2)
**Request:** `{ "page_text": "...", "question": "Rezumă această pagină în 3 puncte." }`  
**Response:** `{ "answer": "...", "latency_ms": 1420, "model": "gemma4:e4b" }`

---

## 4. Распределение ролей (4 участника)

> **Принцип разделения:** Каждый отвечает за свой независимый слой продукта, чтобы работать параллельно без конфликтов в Git. Участник 4 (OpenCode) закрывает визуальный интерфейс, молдавские словари/датасет (включая Hard Negatives для 15 баллов бенчмарков), QA и финальный питч (40 баллов жюри).

### Участник 1 — Backend + Piper TTS + Gemma 4 (+ опц. faster-whisper STT)
- Поднимает `FastAPI` с CORS (чтобы Chrome Extension мог стучаться на `http://localhost:8000`) и эндпоинтами `/api/prepare`, `/api/speak`, `/api/ask`, `/api/health`.
- Подключает **TTS:** `Piper` (`eduardem/piper-liana-romanian` для лучшего звучания на демо + `ro_RO-mihai-medium` MIT fallback, кэш аудио по хэшу текста).
- На этапе Фазы 2 прикручивает **`gemma4:e4b`** (через `Ollama`, `OLLAMA_KEEP_ALIVE=-1` + pre-warm до сцены; `gemma4:e2b` fallback на 8 GB RAM) для «Summarize / Q&A» и описания картинок (Vision). *(Бонус Фазы 2: **STT** через `faster-whisper` (`small`, `int8`) + `/api/transcribe` для голосовых вопросов незрячего пользователя.)*
- Делает единый скрипт запуска `start.sh` / `start.bat`.

### Участник 2 — NLP Core + Контекстный классификатор + Бенчмарк
- Пишет `nlp/normalizer.py`:
  0. **Guard-слой (Hard Negatives):** защищает URL (`legis.md`, `gov.md`), email, версии (`v2.0`), инициалы (`M. Eminescu`) и дозировки (`500 mg`), чтобы ничего не сломать (`FER → 0%`).
  1. Чистка диакритик (`ş/ţ → ș/ț`).
  2. Фильтр мата из `data/bad_words.txt`.
  3. Числа, проценты, даты, римские цифры и `MDL / EUR / USD` в румынские слова.
  4. Однозначные сокращения из `data/abbreviations.json`.
- Пишет `nlp/disambiguator.py` (главная AI-фишка!): контекстный классификатор (`TF-IDF + LogisticRegression` или лёгкий `bert-base-romanian`) для 10–15 спорных сокращений (`art.`, `dr.`, `cap.`, `p.`, `vol.`, `pr.`, `nr.`, `sec.`, `min.`, `m.`), обученный **строго на открытых данных** (без дистилляции закрытых моделей!).
- Пишет `nlp/benchmark.py`: прогоняет `data/test_dataset.json` и сохраняет таблицу «Сырой TTS vs Простой словарь vs Наш контекстный AI» (точность %, **FER — False Expansion Rate %**, мс, RAM).

### Участник 3 — JS-ядро Chrome Extension + локальный PDF-движок
- Делает клиентскую логику в `extension/` (заранее согласовав с Участником 4 список `id` кнопок и блоков в HTML):
  - `manifest.json` (Manifest V3) и `content.js` — забор выделенного текста или всей активной вкладки (`legis.md`, `servicii.gov.md`, молдавские новости). *(Google Docs рендерится в `<canvas>` — не тратим время в Core MVP!)*
  - `popup.js` — очередь аудио-чанков, управление **Play / Pause**, **Skip / Rewind** (по предложениям), **Speed (`0.5x`, `1x`, `1.25x`, `1.5x`)**, тумблер **Bad-words filter**, кнопка **«Сравнить: Сырой TTS vs Наш AI»**, вывод подсветки изменений (`art. 1 → articolul unu`).
  - `pdf_engine.js` на базе **локально забандленного `PDF.js` (0 CDN — работает в Airplane Mode!)**: загрузка локального PDF, счётчик **«Сколько страниц осталось»** (чистый JS), **навигация по главам** (`getOutline()` или поиск `Capitolul / Articolul`) и вызов `/api/ask`.

### Участник 4 (OpenCode) — Frontend UI (HTML/CSS) + Данные Молдовы + QA и Питч
- **Часы 0–3 (Frontend UI + стартовый словарь):** В первый час скидывает У2 стартовый `data/abbreviations.json` (15–20 базовых сокращений, чтобы не блокировать NLP) и верстает чистые интерфейсы по согласованным с Участником 3 `id`:
  - `extension/popup.html` + `styles.css`: плеер (кнопки Play/Pause, Skip/Rewind, селектор скорости, тумблер Bad-words, блок «Было → Стало», поле Q&A).
  - `extension/pdf_reader.html`: боковая панель глав, зона просмотра PDF, индикатор оставшихся страниц и панель плеера.
- **Часы 3–6 (Расширение данных Молдовы — `data/`):** Добирает вручную / с OpenCode:
  - `data/abbreviations.json` (40–60 реальных молдавских/румынских сокращений: `mun.`, `r-nul`, `str.`, `bd.`, `ap.`, `S.R.L.`, `Î.S.`, `IDNP`, `ș.a.m.d.`, `etc.`, `d.p.d.v.`).
  - `data/bad_words.txt` (базовый список RO/RU) и тренировочные примеры для 10–15 спорных аббревиатур с `legis.md` и румынской Википедии.
  - `data/test_dataset.json` — 50–80 реальных предложений из молдавских законов, новостей и адресов с эталонным чтением + **10–15 Hard Negatives** (`gov.md`, email, `M. Eminescu`, `500 mg`, `v2.0`) для проверки `FER → 0%`.
- **Часы 6–12 (QA и Питч):** Тестирует систему «ушами» на `legis.md`, `servicii.gov.md` и локальном PDF, выписывает баги произношения Участнику 2, собирает финальные слайды (проблема → архитектура → цифры бенчмарка + `FER` → экономика и EU Accessibility Act 2028) и репетирует 5-минутное демо.

---

## 5. Почасовой таймлайн на 12 часов

| Время | Что делаем (вся команда) | Контрольная точка (Milestone) |
| :--- | :--- | :--- |
| **0–1 ч** | Утвердить JSON-контракты и `id` HTML-элементов между У3 и У4. У1 поднимает локальный TTS и проверяет звук. У2 создаёт скелет нормализатора + Guard-слой (`FER→0%`). У3 делает `manifest.json`, `content.js` и бандлит локальный `PDF.js`. У4 верстает базовый `popup.html` и начинает `abbreviations.json`. | **Локальный TTS говорит первую фразу по-румынски** на вашем ноутбуке. |
| **1–4 ч** | Параллельная разработка Core MVP: У1 делает `/api/prepare` и `/api/speak`. У2 пишет правила, числа/MDL, мат и контекстный классификатор. У3 подключает JS-логику плеера (Skip/Speed) и `PDF.js` к вёрстке У4. У4 доделывает `pdf_reader.html` и `test_dataset.json` (включая Hard Negatives). | Все модули работают отдельно. |
| **4–6 ч** | **Первая интеграция!** Соединяем Chrome Extension → FastAPI → NLP Normalizer → Local TTS. Проверяем на реальных страницах `legis.md`, `servicii.gov.md` и локальном PDF. | **Core MVP работает сквозняком!** (уже можно показывать жюри). |
| **6–8 ч** | **Фаза 2 (Локальный Q&A + Бенчмарки):** У1+У3 добавляют `/api/ask` (`gemma4:e4b`, Summarize page + Q&A, с pre-warm). У2+У4 прогоняют `benchmark.py` на 50–80 фразах + Hard Negatives и фиксируют реальные цифры (точность, `FER %`, мс, RAM). *(Бонус: если осталось время и RAM, пробуем Vision для картинок и `/api/transcribe` на `faster-whisper` — если тормозит, вырезаем!)* | Готовы Q&A/Summarize + **таблица честных бенчмарков**. |
| **8–10 ч** | **Стресс-тест и полировка:** У4 тестирует сложные тексты/PDF и дошлифовывает CSS, У2 чинит найденные ошибки в правилах. Добавляем кнопку **«Сырой TTS vs Наш AI»** для вау-эффекта на сцене. Проверка работы в **Airplane Mode (выключенный Wi-Fi)**! | Всё работает 100% офлайн без единого краша. |
| **10–12 ч** | Чистый `README.md` с одной командой запуска, финальные слайды с цифрами бенчмарков и **3 прогона 5-минутного живого демо** с таймером (плюс ответы на вопросы жюри). | Готовы забирать **1 000 €**. |

---

## 6. Сценарий 5-минутного живого демо (чтобы порвать зал)
1. **0:00–0:45 — Боль:** Показываете 3 риска из условия (отключение API, нет облачных GPU, румынский язык).
2. **0:45–1:15 — Выключаете Wi-Fi** прямо на экране!
3. **1:15–2:45 — Живое аудио-демо на реальном `legis.md` и PDF:**
   - Включаете режим **«Сырой открытый TTS»** → зал слышит корявое «арт точка один, мун точка Кишинэу».
   - Включаете **ваш AI-режим** → подсветка `art. 1 → articolul unu` + чистый естественный голос + показываете **Speed 1.5x**, **Skip/Rewind**, **Bad-words filter** и **«Сколько страниц осталось / Summarize page»**.
4. **2:45–4:00 — Доказательства (15 баллов):** Таблица бенчмарка на 50+ молдавских фразах (точность «до/после», задержка в мс, расход RAM на обычном ноутбуке — <1 GB для TTS+NLP).
5. **4:00–5:00 — Внедрение и экономика:** Кому нужно завтра (слабовидящие / ANM, `legis.md`/`servicii.gov.md`, школы, банки и колл-центры) + **регуляторный драйвер Молдовы** (гармонизация с EU Accessibility Act, дедлайн **01.01.2028**) + open-source лицензия (`MIT`/`Apache 2.0`) + стоимость 0 €/мес против ElevenLabs / Google TTS.
