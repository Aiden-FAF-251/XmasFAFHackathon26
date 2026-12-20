import {processText} from './modes.mjs';
// The question form that the popup and the PDF reader share. Both use the same element ids.
import { withoutMarkdown } from './answer-text.js';
import { askQuestion, prepareText, transcribeAudio } from './backend-client.js';
import { beep, isMicrophoneAllowed, openMicrophone, startRecording } from './microphone.js';
import { announceSpeaking } from './one-voice.js';
import { byId, errorText } from './player-view.js';

const START_TONE = 880;
const STOP_TONE = 440;

let isBusy = false;
let recording = null; // set only while the listener is speaking

const showProgress = (message) => {
  byId('qa-status').textContent = message;
};

const showAnswer = (answer, { latency_ms: milliseconds, model }, note) => {
  byId('qa-answer').textContent = answer;
  const seconds = (milliseconds / 1000).toLocaleString('ro', { maximumFractionDigits: 1 });
  byId('qa-meta').textContent = [model, `${seconds} s`, note].filter(Boolean).join(' · ');
};

/** @returns {Promise<string>} the answer */
const answerQuestion = async (context, question) => {
  showProgress('Caut răspunsul…');
  byId('qa-answer').textContent = '';
  byId('qa-meta').textContent = '';
  const reply = await askQuestion(context.text, question, showProgress, context.imageBase64 ?? null);
  const plain = withoutMarkdown(reply.answer);
  const filterBadWords = !!byId('bad-words-toggle')?.checked;
  let answer = plain;
  try {
    const chunks = await prepareText(plain, { filterBadWords });
    const normalized = chunks.map((chunk) => chunk.normalized).filter(Boolean).join(' ');
    if (normalized) answer = normalized;
  } catch {
    const {always} = await chrome.storage.local.get({always:{}});
    answer = processText(plain, { abbr:true, filter:filterBadWords, skip:always?.skip }).text;
  }
  showAnswer(answer, reply, context.note);
  showProgress('');
  return answer;
};

const showVoiceButton = (isRecording) => {
  const button = byId('btn-voice');
  button.textContent = isRecording ? 'Gata, am întrebat' : 'Întreabă cu vocea';
  button.classList.toggle('recording', isRecording);
};

/** @returns {Promise<Blob>} what was said until the button was pressed again */
const recordQuestion = async () => {
  const stream = await openMicrophone();
  await beep(START_TONE);
  recording = startRecording(stream);
  showVoiceButton(true);
  try {
    return await recording.finished;
  } finally {
    recording = null;
    showVoiceButton(false);
    beep(STOP_TONE);
  }
};

const askInWriting = async ({ readContext, speak }) => {
  const context = await readContext();
  if (!context) return;
  speak(await answerQuestion(context, byId('qa-question').value));
};

const askByVoice = async ({ readContext, pauseReading, speak }) => {
  // The popup closes when the browser asks for permission, so a page of its own asks for it.
  if (!(await isMicrophoneAllowed())) {
    await chrome.tabs.create({ url: 'microphone.html' });
    return;
  }
  const context = await readContext();
  if (!context) return;
  pauseReading();
  announceSpeaking(); // the other pages must be silent too, or the microphone would hear them
  showProgress('');
  const audio = await recordQuestion();
  showProgress('Ascult înregistrarea…');
  const question = await transcribeAudio(audio);
  if (!question) {
    showProgress('Nu am auzit nicio întrebare. Verifică microfonul și încearcă din nou.');
    return;
  }
  byId('qa-question').value = question;
  const answer = await answerQuestion(context, question);
  const heard = byId('bad-words-toggle').checked
    ? processText(question, { abbr: false, filter: true }).text
    : question;
  speak(`Ai întrebat: ${heard}\n\n${answer}`); // so the listener can tell if it was misheard
};

/** Runs one question at a time and shows why it failed. */
const runQuestion = async (ask) => {
  if (isBusy) return;
  isBusy = true;
  // Not `disabled`, which would make a keyboard user lose their place.
  byId('qa-submit').setAttribute('aria-disabled', 'true');
  try {
    await ask();
  } catch (error) {
    console.warn('Question not answered:', error);
    showProgress(errorText(error.code));
  } finally {
    isBusy = false;
    byId('qa-submit').removeAttribute('aria-disabled');
  }
};

/**
 * @param {{readContext: () => Promise<{text: string, note: string} | null>, pauseReading: () => void,
 *   speak: (text: string) => void}} page readContext returns the text to answer from, with a note if it
 *   is not all of it, or null if there is none (and says so itself)
 */
export const connectQuestions = (page) => {
  byId('qa-form').addEventListener('submit', (event) => {
    event.preventDefault();
    runQuestion(() => askInWriting(page));
  });
  byId('btn-voice').addEventListener('click', () => {
    if (recording) recording.stop();
    else runQuestion(() => askByVoice(page));
  });
};
