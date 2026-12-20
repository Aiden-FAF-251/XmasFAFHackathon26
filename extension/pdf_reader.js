import { prepareText, speakText } from './backend-client.js';
import { announceSpeaking, onOtherPageSpeaking } from './one-voice.js';
import { PagePlayer } from './page-player.js';
import { openPdf } from './pdf_engine.js';
import {
  MAX_QUESTION_CONTEXT,
  byId,
  connectOptions,
  isActive,
  readOptions,
  showError,
  showIfServerIsOff,
  showPlayerState,
  showStatus,
} from './player-view.js';
import { connectQuestions } from './questions.js';

let pdf = null;
let fileNumber = 0; // tells the pages of two files apart
let pageNumber = 0; // the page on screen
let turn = 0; // grows with every command, so late work for an older one is dropped
let state = { status: 'idle', total: 0, index: 0 };

const pageKey = (number) => `${fileNumber}-${number}`;
const isReadingShownPage = () => state.total > 0 && state.pageKey === pageKey(pageNumber);

const player = new PagePlayer({
  prepare: prepareText,
  speak: speakText,
  onChange: (newState) => {
    const hasJustEnded = newState.status === 'ended' && state.status !== 'ended';
    const hasJustStarted = isActive(newState) && !isActive(state);
    state = newState;
    showPlayerState(state);
    if (hasJustStarted) {
      answerPlayer.pause();
      announceSpeaking();
    }
    if (hasJustEnded) readFrom(pageNumber + 1);
  },
});

let questions = null;

const answerPlayer = new PagePlayer({
  prepare: prepareText,
  speak: speakText,
  onChange: ({ status, error }) => {
    questions?.setSpeaking(answerPlayer.isActive);
    if (status === 'error') showError(error);
  },
});

const pauseAll = () => {
  turn += 1;
  player.pause();
  answerPlayer.pause();
};

const speakAnswer = (text) => {
  pauseAll();
  announceSpeaking();
  answerPlayer.open({ key: 'answer', selection: '', blocks: [{ type: 'text', text }] }, readOptions());
};

const showPageNumbers = () => {
  const left = pdf.pageCount - pageNumber;
  byId('page-info').textContent = `Pagina ${pageNumber} din ${pdf.pageCount}`;
  byId('pages-left').textContent = left === 1 ? '1 pagină rămasă' : `${left} pagini rămase`;
  byId('btn-page-prev').disabled = pageNumber <= 1;
  byId('btn-page-next').disabled = pageNumber >= pdf.pageCount;
};

const showPage = async (number) => {
  if (number === pageNumber) return;
  pageNumber = number;
  showPageNumbers();
  const viewer = byId('pdf-viewer');
  const key = pageKey(number);
  try {
    const canvas = await pdf.draw(number, Math.max(viewer.clientWidth - 32, 200));
    if (key !== pageKey(pageNumber)) return; // another page was opened meanwhile
    canvas.setAttribute('aria-hidden', 'true'); // the text is spoken and shown below
    viewer.replaceChildren(canvas);
    viewer.scrollTop = 0;
  } catch (error) {
    console.warn('Page not drawn:', error); // its text can still be read
  }
};

/** Reads from the start of a page, or from a heading on it. Passes over pages without text. */
const readFrom = async (firstPage, heading = '') => {
  turn += 1;
  const thisTurn = turn;
  for (let number = firstPage; number <= pdf.pageCount; number += 1) {
    const text = await pdf.readText(number);
    if (thisTurn !== turn) return;
    if (!text) continue;
    showPage(number);
    const start = Math.max(heading ? text.indexOf(heading) : 0, 0);
    const blocks = [{ type: 'text', text: text.slice(start) }];
    await player.open({ key: pageKey(number), selection: '', blocks }, readOptions());
    return;
  }
  const isWholeFile = firstPage === 1;
  showStatus(isWholeFile ? 'PDF-ul nu are text. Probabil este scanat.' : 'Am ajuns la sfârșitul documentului.');
};

const playOrPause = async () => {
  if (!pdf) {
    showStatus('Alege mai întâi un PDF.');
  } else if (isActive(state)) {
    turn += 1;
    player.pause();
  } else if (isReadingShownPage() && state.status !== 'ended') {
    await player.play();
  } else {
    await readFrom(pageNumber);
  }
};

/** Skipping past the first or last sentence goes on to the neighbouring page. */
const skip = async (step) => {
  const index = state.index + step;
  if (index >= 0 && index < state.total) {
    turn += 1;
    await (step > 0 ? player.next() : player.previous());
  } else {
    await readFrom(Math.max(pageNumber + step, 1));
  }
};

const turnPage = async (step) => {
  const number = pageNumber + step;
  if (isActive(state)) await readFrom(number);
  else await showPage(number);
};

const showChapters = (chapters) => {
  const items = chapters.map(({ title, pageNumber: number }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `${title} · pagina ${number}`;
    button.addEventListener('click', () => readFrom(number, title));
    const item = document.createElement('li');
    item.append(button);
    return item;
  });
  if (items.length === 0) {
    const item = document.createElement('li');
    item.className = 'empty';
    item.textContent = 'Nu am găsit capitole în acest PDF.';
    items.push(item);
  }
  byId('chapter-list').replaceChildren(...items);
};

const openFile = async (file) => {
  turn += 1;
  player.pause();
  showStatus('Deschid PDF-ul…');
  let opened;
  try {
    opened = await openPdf(await file.arrayBuffer());
  } catch (error) {
    console.warn('PDF not opened:', error);
    const isLocked = error.name === 'PasswordException';
    showStatus(isLocked ? 'PDF-ul este protejat cu parolă.' : 'Fișierul nu poate fi deschis ca PDF.');
    return;
  }
  pdf?.close();
  pdf = opened;
  fileNumber += 1;
  pageNumber = 0;
  showStatus(`Am deschis ${file.name}. Apasă Citește.`);
  byId('btn-play').focus();
  await showPage(1);
  const chapters = await opened.findChapters();
  if (pdf === opened) showChapters(chapters);
};

/** The whole file if it fits, else the text from the page on screen onwards. */
const readContext = async () => {
  if (!pdf) {
    showStatus('Alege mai întâi un PDF.');
    return null;
  }
  const texts = await pdf.readAllTexts();
  const all = texts.join('\n\n');
  if (all.length <= MAX_QUESTION_CONTEXT) return { text: all, note: '' };
  const text = texts.slice(pageNumber - 1).join('\n\n').slice(0, MAX_QUESTION_CONTEXT);
  return { text, note: `doar 12.000 de caractere, începând cu pagina ${pageNumber}` };
};

byId('pdf-file').addEventListener('change', ({ target }) => {
  if (target.files[0]) openFile(target.files[0]);
});
byId('btn-play').addEventListener('click', playOrPause);
byId('btn-prev').addEventListener('click', () => skip(-1));
byId('btn-next').addEventListener('click', () => skip(1));
byId('btn-raw').addEventListener('click', () => player.setRaw(!state.isRaw));
byId('btn-page-prev').addEventListener('click', () => turnPage(-1));
byId('btn-page-next').addEventListener('click', () => turnPage(1));
questions = connectQuestions({
  readContext,
  pauseReading: pauseAll,
  speak: speakAnswer,
  stopSpeaking: () => answerPlayer.pause(),
});
onOtherPageSpeaking(pauseAll);

await connectOptions({
  onSpeed: (speed) => {
    player.setSpeed(speed);
    answerPlayer.setSpeed(speed);
  },
  onFilter: (filterBadWords) => player.setFilterBadWords(filterBadWords),
});
showPlayerState(player.state);
await showIfServerIsOff();
