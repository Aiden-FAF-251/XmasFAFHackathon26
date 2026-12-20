// The parts of the page that the popup and the PDF reader share. Both use the same element ids.
import { askQuestion, checkHealth } from './backend-client.js';
import { loadSettings, saveSettings } from './settings.js';

export const MAX_QUESTION_CONTEXT = 12_000; // the server gives the model no more characters than this
const ACTIVE = ['preparing', 'loading', 'playing'];
const READY = 'Offline · local';

const ERRORS = {
  'server-off': 'Serverul local nu răspunde. Pornește start.sh sau start.bat.',
  timeout: 'Serverul local răspunde prea greu. Încearcă din nou.',
  failed: 'Serverul local a întâmpinat o eroare. Încearcă din nou.',
  'protected-page': 'Browserul nu permite citirea acestei pagini.',
  'no-text': 'Pagina nu are text de citit.',
};

export const byId = (id) => document.getElementById(id);

export const isActive = ({ status }) => ACTIVE.includes(status);

export const showStatus = (message) => {
  // Screen readers repeat a status that is set again, even if it is the same.
  if (byId('status').textContent !== message) byId('status').textContent = message;
};

export const showError = (code) => showStatus(ERRORS[code] ?? ERRORS.failed);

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
  byId('bad-words-toggle').addEventListener('change', async ({ target }) => {
    await saveSettings({ filterBadWords: target.checked });
    onFilter(target.checked);
  });
  const settings = await loadSettings();
  showSpeed(settings.rate);
  byId('bad-words-toggle').checked = settings.filterBadWords;
};

const answerQuestion = async (readContext) => {
  const context = await readContext();
  if (!context) return;
  byId('qa-answer').textContent = 'Caut răspunsul…';
  byId('qa-meta').textContent = '';
  try {
    const { answer, latency_ms: milliseconds, model } = await askQuestion(context.text, byId('qa-question').value);
    byId('qa-answer').textContent = answer;
    const seconds = (milliseconds / 1000).toLocaleString('ro', { maximumFractionDigits: 1 });
    byId('qa-meta').textContent = [model, `${seconds} s`, context.note].filter(Boolean).join(' · ');
  } catch (error) {
    console.warn('Question not answered:', error);
    byId('qa-answer').textContent = ERRORS[error.code] ?? ERRORS.failed;
  }
};

/**
 * @param {() => Promise<{text: string, note: string} | null>} readContext returns the text to answer
 *   from, with a note if it is not all of it; null if there is none (and says so itself)
 */
export const connectQuestions = (readContext) => {
  byId('qa-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = byId('qa-submit');
    if (button.getAttribute('aria-disabled') === 'true') return;
    // Not `disabled`, which would make a keyboard user lose their place.
    button.setAttribute('aria-disabled', 'true');
    try {
      await answerQuestion(readContext);
    } finally {
      button.removeAttribute('aria-disabled');
    }
  });
};

export const showIfServerIsOff = async () => {
  try {
    await checkHealth();
  } catch (error) {
    showError(error.code);
  }
};
