import {applyAlways,applyMode,siteChange,siteFor,effective} from './modes.mjs';
// The parts of the page that the popup and the PDF reader share. Both use the same element ids.
import { checkHealth } from './backend-client.js';
import { loadSettings, saveSettings } from './settings.js';

const ACTIVE = ['preparing', 'loading', 'playing'];
const READY = 'Offline · local';

const ERRORS = {
  'server-off': 'Serverul local nu răspunde. Pornește start.sh sau start.bat.',
  timeout: 'Serverul local răspunde prea greu. Încearcă din nou.',
  failed: 'Serverul local a întâmpinat o eroare. Încearcă din nou.',
  'protected-page': 'Browserul nu permite citirea acestei pagini.',
  'no-text': 'Pagina nu are text de citit.',
  'no-recognition': 'Întrebările cu vocea nu sunt instalate pe acest calculator. Vezi README.',
  'microphone-denied': 'Microfonul nu este permis. Permite-l în setările browserului sau ale calculatorului.',
  'no-microphone': 'Microfonul nu poate fi folosit. Verifică dacă este conectat.',
};

export const byId = (id) => document.getElementById(id);

export const isActive = ({ status }) => ACTIVE.includes(status);

export const showStatus = (message) => {
  // Screen readers repeat a status that is set again, even if it is the same.
  if (byId('status').textContent !== message) byId('status').textContent = message;
};

export const errorText = (code) => ERRORS[code] ?? ERRORS.failed;

export const showError = (code) => showStatus(errorText(code));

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

const showPlayButton = (isPlaying) => {
  const icon = document.createElement('span');
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = isPlaying ? '❚❚' : '▶';
  byId('btn-play').replaceChildren(icon, isPlaying ? ' Pauză' : ' Citește');
};

/** Shows what the player last reported. @param {object} state from PagePlayer */
export const showPlayerState = (state) => {
  const hasText = state.total > 0;
  showPlayButton(isActive(state));
  byId('btn-prev').disabled = !hasText;
  byId('btn-next').disabled = !hasText;
  byId('btn-raw').setAttribute('aria-pressed', String(Boolean(state.isRaw)));
  byId('chunk-progress').textContent = hasText ? `${state.index + 1} / ${state.total}` : '0 / 0';
  if (state.chunk) showSentence(state.chunk);
  if (state.status === 'error') showError(state.error);
  else if (state.status === 'preparing') showStatus('Pregătesc textul…');
  else if (state.status === 'loading' && state.chunk?.isPicture) showStatus('Descriu imaginea…');
  else if (state.status === 'ended') showStatus('Am ajuns la sfârșit.');
  else if (state.status !== 'idle') showStatus(READY);
};

/** What the listener chose on the page. */
export const readOptions = () => ({
  filterBadWords: byId('bad-words-toggle').checked,
  speed: Number(byId('speed').value),
});

/** The options page allows speeds that are not in this list. */
const showSpeed = (rate) => {
  const select = byId('speed');
  const value = String(rate);
  if (![...select.options].some((option) => option.value === value)) select.add(new Option(`${value}x`, value));
  select.value = value;
};

/** Shows the saved speed and bad-words choice, and saves them when they change. */
export const connectOptions = async ({ onSpeed, onFilter }) => {
  byId('speed').addEventListener('change', async ({ target }) => {
    await saveSettings({ rate: Number(target.value) });
    onSpeed(Number(target.value));
  });
  const toggle = byId('bad-words-toggle');
  const tab = location.pathname.endsWith('/reader.html')
    ? (await chrome.tabs.query({active:true,currentWindow:true}))[0] : null;
  const site = /^https?:/.test(tab?.url || '') ? siteFor(tab.url) : null;
  let saved = await chrome.storage.local.get(site ? ['always',site] : ['always']);
  let always = saved.always || {};
  const current = () => effective(site ? saved[site] : null, always);
  toggle.checked = current().filter;
  toggle.addEventListener('change', async () => {
    const next = {...current(), filter:toggle.checked};
    try {
      if (site) await applyMode(site,siteChange(saved[site],always,next),tab.id,always);
      else await applyAlways({...always,filter:next.filter});
    } catch (error) {
      toggle.checked = current().filter;
      showStatus(error.message);
    }
  });
  chrome.storage.onChanged.addListener((changes,area) => {
    if (area!=='local' || !(changes.always || changes[site])) return;
    if (changes.always) always = changes.always.newValue || {};
    if (site && changes[site]) saved[site] = changes[site].newValue;
    toggle.checked = current().filter;
    onFilter(toggle.checked);
  });
  showSpeed((await loadSettings(tab)).rate);
};

export const showIfServerIsOff = async () => {
  try {
    await checkHealth();
  } catch (error) {
    showError(error.code);
  }
};
