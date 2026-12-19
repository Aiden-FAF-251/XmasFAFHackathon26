# XmasFAFHackathon26: Spoken Page Reader

A browser extension that describes web pages aloud for blind people. It takes a screenshot of the part of the page on screen, sends it to an AI model running on the same computer, and speaks the description. Then it scrolls on and does the next part. Screenshots never leave the computer and are not saved.

It is built for Windows, macOS and Linux, in Chrome, Edge, Brave and Opera (version 126 of Chromium or later). **So far it has only been tested in Opera 142 on macOS.** See [Testing on another system](#testing-on-another-system).

## Shortcuts

On a Mac keyboard, Alt is the Option key.

| Keys | Action |
|---|---|
| Alt+Shift+N, or the toolbar button | Read this part of the page; press again for the next part |
| Alt+Shift+A | Read to the end; press again to pause or resume |
| Alt+Shift+R | Repeat the last part |
| Alt+Shift+S | Stop |

You can change them under Keyboard shortcuts on the browser's extensions page.

## Setup

1. **Start a model server.** Install [LM Studio](https://lmstudio.ai), download a model that can see images, such as `google/gemma-4-e4b`, and start the local server. The extension finds it at `http://localhost:1234`.
2. **Check that the computer has a voice.** Windows and macOS include voices. On Linux, install `speech-dispatcher` and a voice such as `espeak-ng` with your package manager. Some browsers on Linux must also be started with `--enable-speech-dispatcher`.
3. **Load the extension.** Open the browser's extensions page (`chrome://extensions`, `edge://extensions`, `brave://extensions` or `opera://extensions`), turn on Developer mode, choose Load unpacked, and pick the `extension` folder.
4. Open a web page and press Alt+Shift+N.

The server address, model, voice and speech rate are in the extension's options.

### Using Ollama instead

This has not been tested. Set the server address to `http://localhost:11434` and choose a vision model in the options. If the reader says the server refused the request, set the environment variable `OLLAMA_ORIGINS` to `chrome-extension://*` and restart Ollama.

## Limits

- The model can misread small text or describe something wrongly. Do not rely on it alone for payments, medical or legal matters.
- It describes pages but does not click or type, so it works alongside a screen reader and does not replace one. Both may talk at once.
- Browsers do not let extensions read their own pages or the extension store.
- Reading to the end pauses after 30 parts, because some pages never end.
- The reader's own short messages, such as "End of page", are in English. Descriptions use the language of the page.

## Testing on another system

With the screen off or covered, and then again with the system's screen reader on (NVDA, VoiceOver or Orca):

1. Each shortcut works and does not trigger something else. On Windows, check that Alt+Shift does not switch the keyboard layout.
2. An article reads from top to bottom and ends with "End of page".
3. Reading to the end can be paused, resumed and stopped.
4. With the model server stopped, the reader says so. Once it is started, the next press reads the same part.
5. On Linux without a voice, a notification appears.

## Development

There is nothing to install or build. With Node.js 22 or later, run the tests:

```bash
npm test
```

After changing the code, press Reload for the extension on the extensions page.
