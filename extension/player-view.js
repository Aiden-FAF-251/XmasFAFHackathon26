// The parts of the page that the popup and the PDF reader share. Both use the same element ids.
import { checkHealth } from './backend-client.js';
import { loadSettings, saveSettings } from './settings.js';

export const MAX_QUESTION_CONTEXT = 12_000; // the server gives the model no more characters than this
const ACTIVE = ['preparing', 'loading', 'playing'];
const READY = ''; // badge stays hidden while idle/playing and appears only for active notices or errors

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
  const button = byId('btn-play');
  const label = isPlaying ? 'Pauză' : 'Citește';
  // CSS swaps the play/pause SVG icon based on data-playing.
  button.dataset.playing = String(isPlaying);
  button.setAttribute('aria-label', label);
  button.title = label;
  button.textContent = label;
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
  else if (state.status === 'preparing') showStatus('Pregătesc…');
  else if (state.status === 'loading' && state.chunk?.isPicture) showStatus('Descriu imaginea…');
  else if (state.status === 'ended') showStatus('Sfârșit');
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
  byId('bad-words-toggle').addEventListener('change', async ({ target }) => {
    await saveSettings({ filterBadWords: target.checked });
    onFilter(target.checked);
  });
  const settings = await loadSettings();
  showSpeed(settings.rate);
  byId('bad-words-toggle').checked = settings.filterBadWords;
};

export const showIfServerIsOff = async () => {
  try {
    await checkHealth();
  } catch (error) {
    showError(error.code);
  }
};
