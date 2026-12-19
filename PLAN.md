# Боевой план на 12 часов: Sovereign Romanian AI Reader (1 000 €)

**Идея:** Офлайн-читалка и Chrome-расширение для румынского языка в Молдове (`legis.md`, `servicii.gov.md`, новости, локальные PDF). Правильно раскрывает аббревиатуры по контексту (`art. 1 → articolul unu`, `dr. → doctor / dreapta`), защищает URL/инициалы/дозировки (`FER → 0%`), фильтрует мат, озвучивает локальным TTS (`Piper ro_RO`), умеет перематывать по предложениям, менять скорость и кратко пересказывать страницу / отвечать на вопросы через локальную модель — **100% без интернета и зарубежных API**.

---

## 1. Архитектура и поток данных (Data Flow)

```mermaid
flowchart LR
    UI["Chrome Extension / PDF Reader\n(Play/Pause, Skip, Speed 0.5x-1.5x, Q&A)"] -->|JSON| API["Local FastAPI Server\n(localhost:8000)"]
    API -->|/api/prepare| NORM["NLP Pipeline\n0. URL/Email/Dosage Guard (FER→0%)\n1. Diacritics + Bad words\n2. Rules + Numbers/MDL\n3. Context Classifier (art./dr./cap.)"]
    NORM -->|/api/speak| TTS["Local Piper TTS (ro_RO)\nAudio WAV per sentence"]
    TTS --> UI
    API -->|/api/ask| LLM["Local Small LLM (Ollama)\nQwen 2.5 3B / Gemma 3 4B\n(Summarize / Q&A, KEEP_ALIVE=-1)"]
    LLM --> UI
```

**Стек (простой и без боли с установкой):**
- **Backend + NLP + TTS:** Python 3.11+, `FastAPI`, `uvicorn`, `piper-tts` (голоса `eduardem/piper-liana-romanian` для демо + `ro_RO-mihai-medium` MIT fallback), `num2words`, `scikit-learn` (или `transformers` с румынским `RoBERTa`)
- **Q&A / Summarize (Фаза 2):** `Ollama` (`qwen2.5:3b` или `gemma3:4b`, `OLLAMA_KEEP_ALIVE=-1` + pre-warm до сцены) — локально по HTTP
- **Frontend:** Chrome Extension (Manifest V3, чистый HTML/CSS/JS) + 1 локальная страница `reader.html` с **локально забандленным `PDF.js` (0 CDN — работает в Airplane Mode!)**

---

## 2. Структура проекта (ноль конфликтов в Git)

Каждый участник работает в **своей папке** и не ломает код других:

```text
ro-voice-sovereign/
├── backend/                  # Участник 1 (API + Piper TTS + Ollama)
│   ├── main.py               # FastAPI: /api/prepare, /api/speak, /api/ask, /api/health
│   ├── tts_engine.py         # Обёртка над Piper ro_RO + кэш аудио
│   ├── qa_engine.py          # Запросы в локальный Ollama (/ask)
│   └── requirements.txt
├── nlp/                      # Участник 2 (Нормализатор + Классификатор + Бенчмарк)
│   ├── normalizer.py         # Диакритики, мат, числа/MDL, правила + контекст
│   ├── disambiguator.py      # Контекстный классификатор для спорных (art., dr., cap.)
│   └── benchmark.py          # Авто-прогон датасета: точность, мс, RAM
├── extension/                # Участник 3 (Chrome Extension + Web PDF Reader)
│   ├── manifest.json         # Manifest V3
│   ├── popup.html / popup.js # Плеер + «Было → Стало» + кнопка Q&A
│   ├── content.js            # Забор выделенного текста / страницы
│   └── pdf_reader.html       # Локальная читалка PDF (PDF.js + главы + счётчик страниц)
├── data/                     # Участник 4 (БЕЗ AI-кодинга: словари, датасет, презентация)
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
**Response:** `{ "answer": "...", "latency_ms": 1420, "model": "qwen2.5:3b" }`

---

## 4. Распределение ролей (учитывая 1 участника БЕЗ AI-инструментов!)

> **Ключевое решение:** Участник без AI-кодинга **не пишет сложный код** — он закрывает **55 из 100 баллов хакатона** (румынские данные, словари, честный тест-датасет для бенчмарка, тестирование голоса ушами, экономику и презентацию). Это критическая роль, без которой технари проигрывают!

### Участник 1 (с AI) — Backend + Piper TTS + Ollama
- Поднимает `FastAPI` с CORS (чтобы Chrome Extension мог стучаться на `http://localhost:8000`).
- Ставит локальный **Piper TTS** с румынским голосом (`eduardem/piper-liana-romanian` для лучшего звучания на демо + `ro_RO-mihai-medium` MIT fallback), настраивает `/api/speak` с кэшем по хэшу текста.
- На этапе Фазы 2 прикручивает локальный **Ollama** (`/api/ask`, `OLLAMA_KEEP_ALIVE=-1` + pre-warm, следить за RAM на 8–16 GB ноуте) для «Summarize / Q&A».
- Делает единый скрипт запуска `start.sh` / `start.bat`.

### Участник 2 (с AI) — NLP Core + Контекстный классификатор + Бенчмарк
- Пишет `nlp/normalizer.py`:
  0. **Guard-слой (Hard Negatives):** защищает URL (`legis.md`, `gov.md`), email, версии (`v2.0`), инициалы (`M. Eminescu`) и дозировки (`500 mg`), чтобы ничего не сломать (`FER → 0%`).
  1. Чистка диакритик (`ş/ţ → ș/ț`).
  2. Фильтр мата из `data/bad_words.txt`.
  3. Числа, проценты, даты, римские цифры и `MDL / EUR / USD` в румынские слова.
  4. Однозначные сокращения из `data/abbreviations.json`.
- Пишет `nlp/disambiguator.py` (главная AI-фишка!): контекстный классификатор (`TF-IDF + LogisticRegression` или лёгкий `bert-base-romanian`) для 10–15 спорных сокращений (`art.`, `dr.`, `cap.`, `p.`, `vol.`, `pr.`, `nr.`, `sec.`, `min.`, `m.`), обученный **строго на открытых данных** (без дистилляции закрытых моделей!).
- Пишет `nlp/benchmark.py`: прогоняет `data/test_dataset.json` и сохраняет таблицу «Сырой TTS vs Простой словарь vs Наш контекстный AI» (точность %, **FER — False Expansion Rate %**, мс, RAM).

### Участник 3 (с AI) — Chrome Extension + PDF-читалка
- Делает Chrome Extension (Manifest V3):
  - Забирает выделенный текст или весь текст активной вкладки (`legis.md`, `servicii.gov.md`, молдавские новости). *(Google Docs рендерится в `<canvas>` — не тратим время в Core MVP!)*
  - Удобный плеер в popup / боковой панели: **Play / Pause**, **Skip / Rewind** (по предложениям), **Speed (`0.5x`, `1x`, `1.25x`, `1.5x`)**, тумблер **Bad-words filter**, кнопка **«Сравнить: Сырой TTS vs Наш AI»** (убийственно для демо!).
  - Подсветка изменений (`art. 1 → articolul unu`).
- Делает `pdf_reader.html` на базе **локального `PDF.js` (без CDN!)**: открывает любой локальный PDF, показывает **«Сколько страниц осталось»** (чистый JS!), **навигацию по главам** (`getOutline()` или поиск `Capitolul / Articolul`) и кнопки **Summarize / Q&A**.

### Участник 4 (БЕЗ AI) — Данные Молдовы, Словари, QA и Питч (55 баллов!)
- **Часы 0–3:** Создаёт вручную в обычном текстовом редакторе:
  - `data/abbreviations.json` (40–60 реальных молдавских/румынских сокращений: `mun.`, `r-nul`, `str.`, `bd.`, `ap.`, `S.R.L.`, `Î.S.`, `IDNP`, `ș.a.m.d.`, `etc.`, `d.p.d.v.`).
  - `data/bad_words.txt` (базовый список RO/RU).
  - **Тренировочные примеры** для 10–15 спорных аббревиатур с `legis.md` и румынской Википедии (по 15–20 реальных предложений на каждое значение, например `art.` = *articolul* vs *artă*).
- **Часы 3–6:** Собирает **честный тестовый датасет** (`data/test_dataset.json`) — 50–80 реальных предложений из молдавских законов, новостей и адресов с эталонным правильным чтением + **10–15 Hard Negatives** (`gov.md`, email, `M. Eminescu`, `500 mg`, `v2.0`) для проверки `FER → 0%`.
- **Часы 6–9:** Тестирует систему «ушами» как реальный пользователь (на `legis.md`, `servicii.gov.md`, PDF-учебнике) и выписывает баги произношения Участнику 2.
- **Часы 9–12:** Делает слайды (проблема → архитектура → цифры бенчмарка → экономика vs облачный ElevenLabs/Google TTS → реальное внедрение в Молдове) и репетирует 5-минутное демо.

---

## 5. Почасовой таймлайн на 12 часов

| Время | Что делаем (вся команда) | Контрольная точка (Milestone) |
| :--- | :--- | :--- |
| **0–1 ч** | Создать Git-репо, утвердить JSON-контракты. У1 ставит Piper ro_RO и проверяет звук. У2 создаёт скелет нормализатора. У3 создаёт пустой Chrome Extension. У4 собирает `abbreviations.json` и примеры с `legis.md`. | **Piper говорит первую фразу по-румынски** на вашем ноутбуке. |
| **1–4 ч** | Параллельная разработка Core MVP: У1 делает `/prepare` и `/speak` (сначала с заглушкой). У2 пишет правила, числа/MDL, мат и обучает контекстный классификатор на данных У4. У3 делает плеер (Play/Pause, Skip/Rewind, Speed) + `pdf_reader.html`. У4 доделывает `test_dataset.json`. | Все 3 части работают отдельно. |
| **4–6 ч** | **Первая интеграция!** Соединяем Chrome Extension → FastAPI → NLP Normalizer → Piper TTS. Проверяем на реальной странице `legis.md` и на PDF. | **Core MVP работает сквозняком!** (уже можно показывать жюри). |
| **6–8 ч** | **Фаза 2 (Локальная LLM + Бенчмарки):** У1+У3 добавляют `/ask` (Summarize page + Q&A через локальный Ollama). У2+У4 прогоняют `benchmark.py` на 50–80 фразах и фиксируют реальные цифры (точность, мс, RAM). *(Бонус: если осталось время и ноут тянет, тест Vision-модели для картинок — если тормозит, смело вырезаем!)* | Готовы Q&A/Summarize + **таблица честных бенчмарков**. |
| **8–10 ч** | **Стресс-тест и полировка:** У4 тестирует сложные тексты и PDF, У2 чинит найденные ошибки в правилах. Добавляем кнопку в плагине **«Сырой TTS vs Наш AI»** для вау-эффекта на сцене. Проверка работы с **выключенным Wi-Fi**! | Всё работает 100% офлайн без единого краша. |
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
