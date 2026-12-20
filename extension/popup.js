import { askQuestion, checkHealth } from './backend-client.js';
import { readPageText } from './content.js';
import { withoutFragment } from './page-address.js';
import { Target, handleRequests, request } from './protocol.js';
import { loadSettings, saveSettings } from './settings.js';

const MAX_TEXT_LENGTH = 500_000; // the server accepts no more
const MAX_QUESTION_CONTEXT = 12_000; // the server gives the model no more than this
const ACTIVE = ['preparing', 'loading', 'playing'];

const ERRORS = {
  'server-off': 'Serverul local nu răspunde. Pornește start.sh sau start.bat.',
  timeout: 'Serverul local răspunde prea greu. Încearcă din nou.',
  failed: 'Serverul local a întâmpinat o eroare. Încearcă din nou.',
  'protected-page': 'Browserul nu permite citirea acestei pagini.',
  'no-text': 'Pagina nu are text de citit.',
};

const byId = (id) => document.getElementById(id);
let state = { status: 'idle', total: 0 }; // what the player last reported

const showStatus = (message) => {
  // Screen readers repeat a status that is set again, even if it is the same.
  if (byId('status').textContent !== message) byId('status').textContent = message;
};

const showError = (code) => showStatus(ERRORS[code] ?? ERRORS.failed);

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

/** Puts the corrected words of a sentence in <mark>. Text from the page is never used as HTML. */
const highlightChanges = (text, changes) => {
  const parts = [];
  let position = 0;
  for (const { to } of changes) {
    const start = to ? text.indexOf(to, position) : -1;
    if (start < 0) continue;
    const mark = document.createElement('mark');
    mark.textContent = to;
    parts.push(text.slice(position, start), mark);
    position = start + to.length;
  }
  return [...parts, text.slice(position)];
};

const showSentence = ({ original, normalized, changes }) => {
  byId('chunk-original').textContent = original;
  byId('chunk-normalized').replaceChildren(...highlightChanges(normalized, changes));
  const lines = changes.map(({ from, to }) => `${from} → ${to}`);
  byId('changes-list').replaceChildren(
    ...(lines.length > 0 ? lines : ['Nicio schimbare în această propoziție.']).map((line) => {
      const item = document.createElement('li');
      item.textContent = line;
      item.classList.toggle('empty', lines.length === 0);
      return item;
    }),
  );
};

const showPlayButton = (isActive) => {
  const icon = document.createElement('span');
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = isActive ? '❚❚' : '▶';
  byId('btn-play').replaceChildren(icon, isActive ? ' Pauză' : ' Citește');
};

const showState = (newState) => {
  if (!newState) return;
  state = newState;
  const hasText = state.total > 0;
  showPlayButton(ACTIVE.includes(state.status));
  byId('btn-prev').disabled = !hasText;
  byId('btn-next').disabled = !hasText;
  byId('btn-raw').setAttribute('aria-pressed', String(Boolean(state.isRaw)));
  byId('chunk-progress').textContent = hasText ? `${state.index + 1} / ${state.total}` : '0 / 0';
  if (state.chunk) showSentence(state.chunk);
  if (state.status === 'error') showError(state.error);
  else if (state.status === 'preparing') showStatus('Pregătesc textul…');
  else if (state.status === 'ended') showStatus('Am ajuns la sfârșit.');
  else if (state.status !== 'idle') showStatus('Offline · local');
};

/** @returns {Promise<{key: string, selection: string, text: string} | null>} null if not readable */
const readPage = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPageText });
    return { ...result, key: `${tab.id} ${withoutFragment(result.url)}` };
  } catch (error) {
    console.warn('Page not readable:', error);
    showError('protected-page');
    return null;
  }
};

const playOrPause = async () => {
  if (ACTIVE.includes(state.status)) {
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
  const text = (page.selection || page.text).slice(0, MAX_TEXT_LENGTH);
  if (!text) {
    showError('no-text');
    return;
  }
  await tellPlayer('player-open', {
    page: { key: page.key, selection: page.selection, text },
    options: { filterBadWords: byId('bad-words-toggle').checked, speed: Number(byId('speed').value) },
  });
};

const ask = async (event) => {
  event.preventDefault();
  const button = byId('qa-submit');
  if (button.getAttribute('aria-disabled') === 'true') return;
  const page = await readPage();
  if (!page) return;
  // Not `disabled`, which would make a keyboard user lose their place.
  button.setAttribute('aria-disabled', 'true');
  byId('qa-answer').textContent = 'Caut răspunsul…';
  byId('qa-meta').textContent = '';
  try {
    const context = page.text.slice(0, MAX_QUESTION_CONTEXT);
    const { answer, latency_ms: milliseconds, model } = await askQuestion(context, byId('qa-question').value);
    byId('qa-answer').textContent = answer;
    const seconds = (milliseconds / 1000).toLocaleString('ro', { maximumFractionDigits: 1 });
    const limit = page.text.length > MAX_QUESTION_CONTEXT ? ' · doar începutul paginii (12.000 de caractere)' : '';
    byId('qa-meta').textContent = `${model} · ${seconds} s${limit}`;
  } catch (error) {
    console.warn('Question not answered:', error);
    byId('qa-answer').textContent = ERRORS[error.code] ?? ERRORS.failed;
  } finally {
    button.removeAttribute('aria-disabled');
  }
};

const showStart = async () => {
  const settings = await loadSettings();
  byId('speed').value = String(settings.playerSpeed);
  byId('bad-words-toggle').checked = settings.filterBadWords;
  showState(await tellPlayer('player-state'));
  try {
    await checkHealth();
  } catch (error) {
    showError(error.code);
  }
};

byId('btn-play').addEventListener('click', playOrPause);
byId('btn-prev').addEventListener('click', () => tellPlayer('player-previous'));
byId('btn-next').addEventListener('click', () => tellPlayer('player-next'));
byId('btn-raw').addEventListener('click', () => tellPlayer('player-raw', { isRaw: !state.isRaw }));
byId('speed').addEventListener('change', async ({ target }) => {
  await saveSettings({ playerSpeed: Number(target.value) });
  await tellPlayer('player-speed', { speed: Number(target.value) });
});
byId('bad-words-toggle').addEventListener('change', async ({ target }) => {
  await saveSettings({ filterBadWords: target.checked });
  await tellPlayer('player-filter', { filterBadWords: target.checked });
});
byId('qa-form').addEventListener('submit', ask);

handleRequests(Target.POPUP, { showState });
showStart();
