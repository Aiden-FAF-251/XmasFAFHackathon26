# Cititor RO 0.6.2

Load the unpacked **extension** directory in Edge or Chrome. Open Cititor RO and press
**Citește** to read the selection or page. **Filtru cuvinte interzise** controls speech
in the player and PDF reader. **Abrevieri, filtru pe pagină și descriere** opens live
page tools, automatic replacements and the screenshot description button.

The Windows offline distribution includes Python, llama.cpp, Gemma 4 E4B with vision,
Piper Mihai and Whisper Small. Run START.cmd from the extracted directory. Use START-CPU.cmd
if the GPU driver is incompatible. Stop the server with Ctrl+C before running TEST.cmd.
See [Integration and verification](INTEGRATION.md) for source installation and tests.


A browser extension that reads web pages aloud for blind people, including their images. For the part of the page on screen it:

1. copies the visible text straight from the page, so every word is exact;
2. cuts each image, chart or diagram out of a screenshot and has an AI model on the same computer describe it;
3. speaks the text and the descriptions in page order, and can show them in a separate window.

Then it scrolls on and does the next part. Images never leave the computer and are not saved. Text is read even when the model server is off.

It is built for Windows, macOS and Linux, in Chrome, Edge, Brave and Opera (version 126 of Chromium or later). The combined interface has headless Chromium tests on Windows. See [Testing on another system](#testing-on-another-system).

## Reading in Romanian

The reader link opens a player that reads the whole page with its pictures, or only the selected text, with a Romanian voice. It says abbreviations, numbers and dates as words, and lists what it changed under "Ce s-a schimbat". The voice is Piper's Mihai (`ro_RO-mihai-medium`). It needs the local server: run `./start.sh` (or `start.bat` on Windows) first.

You can skip between sentences, change the speed, filter bad words, ask a question about the page, and compare the result with the uncorrected voice. Reading goes on when the popup closes.

Before each picture it says "Aici este o imagine.", then reads the text in the picture or describes it. This needs the model server. The picture is cut out of a screenshot, so the page scrolls to it for a moment and back, and its tab must stay in front. Otherwise the player says that it could not describe the picture and reads on.

## Questions

Under "Întreabă despre pagină" you can type a question about the page or the PDF, or ask it aloud with "Întreabă cu vocea". Speak after the beep, then press the button again. Reading pauses meanwhile. The local model answers from the text of the page, and Mihai reads the answer aloud. After a spoken question he first repeats what he understood. Alt+Shift+S stops him, and "Citește" goes on reading the page from where it was.

The first time, a page opens that asks for the microphone. The recording stays on this computer, is never saved, and ends by itself after a minute.

Source installs for spoken questions need one more package and a speech model of about 460 MB. Download them once, while online, then restart the local server. Typed questions work without them.

```bash
./venv/bin/pip install -r backend/requirements-stt.txt
```

```bash
./venv/bin/python -c "from faster_whisper.utils import download_model; download_model('small')"
```

On Windows, use `venv\Scripts\python -m pip` and `venv\Scripts\python` instead.

## PDF files

Choose "Deschide PDF" in the popup, then pick a file from the computer. The page shows the chapters and how many pages are left, and reads on from page to page. The file never leaves the computer. Scanned PDFs have no text to read, and the page says so.

## Shortcuts

On a Mac keyboard, Alt is the Option key.

| Keys | Action |
|---|---|
| Assign abbr in the browser | Toggle live abbreviation expansion |
| Assign filter in the browser | Toggle the live language filter |
| Assign describe in the browser | Describe the page with Gemma and Piper |
| Alt+Shift+N | Read this part of the page; press again for the next part |
| Alt+Shift+A | Read to the end; press again to pause or resume. Also pauses and resumes the popup's reading |
| Alt+Shift+R | Repeat the last part |
| Alt+Shift+S | Stop |

You can change them under Keyboard shortcuts on the browser's extensions page.

## Setup

1. **Start the local server** with `./start.sh` (or `start.bat` on Windows). It corrects and speaks Romanian text.
2. **Start a model server.** Install [LM Studio](https://lmstudio.ai), download a model that can see images, such as `google/gemma-4-e4b`, and start the local server. For LM Studio, change the extension server in Options from http://127.0.0.1:8082 to `http://localhost:1234`.
3. **Check that the computer has a voice,** as a backup for when the local server is off, and for Russian text. The backup for Romanian must be a Romanian voice. Windows and macOS include voices. Online voices are never used, because they send the text to another computer. On Linux, install `speech-dispatcher` and a voice such as `espeak-ng` with your package manager. Some browsers on Linux must also be started with `--enable-speech-dispatcher`.
4. **Load the extension.** Open the browser's extensions page (`chrome://extensions`, `edge://extensions`, `brave://extensions` or `opera://extensions`), turn on Developer mode, choose Load unpacked, and pick the `extension` folder.
5. Open a web page and press Alt+Shift+A.

The server address, model, voice and speech rate are in the extension's options. To see the text as well, choose Arată textul într-o fereastră there. It is never added to the web page, where the page's own scripts could read it.

### Using Ollama instead

This has not been tested. Set the server address to `http://localhost:11434` and choose a vision model in the options. If the reader says the server refused the request, set the environment variable `OLLAMA_ORIGINS` to `chrome-extension://*` and restart Ollama.

## Limits

- Page text is exact, but the model can describe an image wrongly or misread text inside one. It gets the page title and the image's label to help. Do not rely on descriptions alone for payments, medical or legal matters.
- The popup reads at most the first 8 parts of a very tall picture, and questions about the page use only its text, not its pictures.
- Images smaller than 100 by 60 pixels, background images, and the contents of form fields are skipped.
- Tables are read cell by cell.
- It describes pages but does not click or type, so it works alongside a screen reader and does not replace one. Both may talk at once.
- Browsers do not let extensions read their own pages or the extension store.
- Images can be described only while the browser window is not minimised or covered by another window, because browsers stop drawing it. Text is still read.
- Reading to the end pauses after 30 parts, because some pages never end.
- Everything is read as Romanian, so English text sounds wrong. The one exception is Russian text, which the shortcuts read with the browser's own voice.
- While the local server is off, the shortcuts use the browser's Romanian voice, which does not expand abbreviations. If the computer has none, a notification says so.

## Testing on another system

With the screen off or covered, and then again with the system's screen reader on (NVDA, VoiceOver or Orca):

1. Each shortcut works and does not trigger something else. On Windows, check that Alt+Shift does not switch the keyboard layout.
2. An article reads from top to bottom and ends with "Sfârșitul paginii".
3. Reading to the end can be paused, resumed and stopped.
4. With the model server stopped, text is still read and the reader says it could not describe the images. Once it is started, Repeat describes them.
5. On Linux without a voice, a notification appears.

## Development

There is nothing to install or build. With Node.js 22.1 or later, run the tests:

```bash
npm test
```

After changing the code, press Reload for the extension on the extensions page.
