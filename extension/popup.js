import { transcribeAudio } from './backend-client.js';
import { readPageText } from './content.js';
import { withoutFragment } from './page-address.js';
import {
  byId,
  connectOptions,
  isActive,
  readOptions,
  showError,
  showIfServerIsOff,
  showPlayerState,
} from './player-view.js';
import { connectQuestions } from './questions.js';
import { Target, handleRequests, request } from './protocol.js';
import { loadSettings } from './settings.js';

const MAX_TEXT_LENGTH = 500_000; // the server accepts no more

let state = { status: 'idle', total: 0 }; // what the player last reported

const showState = (newState) => {
  if (!newState) return;
  state = newState;
  showPlayerState(state);
};

/** The player lives in the offscreen page, so it keeps reading when this popup closes. */
const tellPlayer = async (type, payload) => {
  try {
    await request(Target.BROWSER, 'openReader');
    return await request(Target.READER, type, payload);
  } catch (error) {
    console.error(`${type} failed:`, error);
    showError('failed');
    return null;
  }
};

/** @returns {Promise<object | null>} what readPageText returns, with the tab; null if not readable */
const readPage = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPageText });
    return { ...result, tabId: tab.id, key: `${tab.id} ${withoutFragment(result.url)}` };
  } catch (error) {
    console.warn('Page not readable:', error);
    showError('protected-page');
    return null;
  }
};

const playOrPause = async () => {
  if (isActive(state)) {
    await tellPlayer('player-pause');
    return;
  }
  const page = await readPage();
  if (!page) return;
  const isSameText = !page.selection || page.selection === state.selection;
  if (state.total > 0 && state.pageKey === page.key && isSameText) {
    await tellPlayer('player-play');
    return;
  }
  const blocks = page.selection ? [{ type: 'text', text: page.selection }] : page.blocks;
  if (blocks.length === 0) {
    showError('no-text');
    return;
  }
  await tellPlayer('player-open', {
    page: {
      key: page.key,
      tabId: page.tabId,
      title: page.title,
      selection: page.selection,
      blocks: blocks.map((block) =>
        block.type === 'text' ? { ...block, text: block.text.slice(0, MAX_TEXT_LENGTH) } : block,
      ),
    },
    options: { ...readOptions(), settings: await loadSettings({url:page.url}) },
  });
};

const readContext = async () => {
  const page = await readPage();
  if (!page) return null;
  return {text:page.text, note:'' };
};

byId('btn-play').addEventListener('click', playOrPause);
byId('btn-prev').addEventListener('click', () => tellPlayer('player-previous'));
byId('btn-next').addEventListener('click', () => tellPlayer('player-next'));
byId('btn-raw').addEventListener('click', () => tellPlayer('player-raw', { isRaw: !state.isRaw }));
connectQuestions({
  readContext,
  pauseReading: () => {}, // the offscreen page pauses when it is told that others need silence
  speak: (text) => tellPlayer('speak-answer', { text, options: readOptions() }),
});
byId('question-file').addEventListener('change', async ({target}) => {
  const file = target.files[0];
  if (!file) return;
  const status = byId('question-status');
  target.value = '';
  if (file.size > 25 * 1024 * 1024) {
    status.textContent = 'Fișierul depășește 25 MB.';
    return;
  }
  target.disabled = true;
  status.textContent = 'Transcriu întrebarea local…';
  try {
    const text = await transcribeAudio(file);
    if (text) byId('qa-question').value = text;
    status.textContent = text ? 'Verifică întrebarea și apasă Întreabă.' : 'Nu am detectat voce.';
    byId('qa-question').focus();
  } catch {
    status.textContent = 'Verifică fișierul audio, durata și disponibilitatea modelului Whisper.';
  } finally { target.disabled = false; }
});
handleRequests(Target.POPUP, { showState });

await connectOptions({
  onSpeed: (speed) => tellPlayer('player-speed', { speed }),
  onFilter: () => {}, // the offscreen player listens to storage changes directly
});
showState(await tellPlayer('player-state'));
await showIfServerIsOff();
