// The question form that the popup and the PDF reader share. Both use the same element ids.
import { withoutMarkdown } from './answer-text.js';
import { askQuestion, transcribeAudio } from './backend-client.js';
import { beep, isMicrophoneAllowed, openMicrophone, startRecording } from './microphone.js';
import { announceSpeaking } from './one-voice.js';
import { byId, errorText } from './player-view.js';

const START_TONE = 880;
const STOP_TONE = 440;
const SLOW_ANSWER_MS = 2_000;

let isBusy = false;
let recording = null; // set only while the listener is speaking
let lastSpoken = ''; // what the repeat button says

const showProgress = (message) => {
  byId('qa-status').textContent = message;
};

const showAnswer = (answer, { latency_ms: milliseconds, model }, note) => {
  byId('qa-answer').textContent = answer;
  const seconds = (milliseconds / 1000).toLocaleString('ro', { maximumFractionDigits: 1 });
  byId('qa-meta').textContent = [model, `${seconds} s`, note].filter(Boolean).join(' · ');
};

/** Everything important is both shown and spoken, because listeners may not see the screen. */
const tell = (message, { speak }) => {
  showProgress(message);
  speak(message);
};

const readContextOrExplain = async ({ readContext, speak }) => {
  const context = await readContext();
  if (!context) speak(byId('status').textContent);
  return context;
};

const speakAnswer = (text, { speak }) => {
  lastSpoken = text;
  byId('btn-repeat-answer').hidden = false;
  speak(text);
};

/** @returns {Promise<string>} the answer */
const answerQuestion = async (context, question, { speak }) => {
  // A quick answer should not be held up, but a long silence sounds as if nothing works.
  const timer = setTimeout(() => speak('Caut răspunsul. Mai durează puțin.'), SLOW_ANSWER_MS);
  byId('btn-repeat-answer').hidden = true;
  showProgress('Caut răspunsul…');
  byId('qa-answer').textContent = '';
  byId('qa-meta').textContent = '';
  const reply = await askQuestion(context.text, question).finally(() => clearTimeout(timer));
  const answer = withoutMarkdown(reply.answer);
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

const askInWriting = async (page) => {
  const context = await readContextOrExplain(page);
  if (!context) return;
  speakAnswer(await answerQuestion(context, byId('qa-question').value, page), page);
};

const askByVoice = async (page) => {
  // The popup closes when the browser asks for permission, so a page of its own asks for it.
  if (!(await isMicrophoneAllowed())) {
    await chrome.tabs.create({ url: 'microphone.html' });
    return;
  }
  const context = await readContextOrExplain(page);
  if (!context) return;
  page.pauseReading();
  announceSpeaking(); // the other pages must be silent too, or the microphone would hear them
  showProgress('');
  const audio = await recordQuestion();
  showProgress('Ascult înregistrarea…');
  const question = await transcribeAudio(audio);
  if (!question) {
    tell('Nu am auzit nicio întrebare. Verifică microfonul și încearcă din nou.', page);
    return;
  }
  byId('qa-question').value = question;
  const answer = await answerQuestion(context, question, page);
  // The question too, so the listener can tell if it was misheard.
  speakAnswer(`Ai întrebat: ${question}\n\n${answer}`, page);
};

/** Runs one question at a time and says why it failed. */
const runQuestion = async (ask, page) => {
  if (isBusy) return;
  isBusy = true;
  // Not `disabled`, which would make a keyboard user lose their place.
  byId('qa-submit').setAttribute('aria-disabled', 'true');
  try {
    await ask(page);
  } catch (error) {
    console.warn('Question not answered:', error);
    tell(errorText(error.code), page);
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
    runQuestion(askInWriting, page);
  });
  byId('btn-voice').addEventListener('click', () => {
    if (recording) recording.stop();
    else runQuestion(askByVoice, page);
  });
  byId('btn-repeat-answer').addEventListener('click', () => {
    if (!recording) page.speak(lastSpoken); // or the microphone would hear it
  });
};
