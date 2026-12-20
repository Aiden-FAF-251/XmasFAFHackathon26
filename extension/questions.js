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
let activeSpeakButton = null; // the chat speaker icon currently reading aloud

const showProgress = (message) => {
  byId('qa-status').textContent = message;
};

const setButtonSpeaking = (button, isSpeaking) => {
  if (!button) return;
  const label = isSpeaking ? 'Oprește vocea' : 'Ascultă răspunsul';
  button.dataset.speaking = String(isSpeaking);
  button.setAttribute('aria-label', label);
  button.title = label;
};

// Appends one user or assistant bubble to the chat thread and keeps the latest message in view.
const addChatMessage = (role, text, isPending = false) => {
  const thread = byId('qa-messages');
  thread.querySelector('.chat-empty')?.remove();

  const item = document.createElement('div');
  item.className = `chat-msg ${role}${isPending ? ' pending' : ''}`;

  const body = document.createElement('p');
  body.className = 'chat-text';
  body.textContent = text;
  item.append(body);

  thread.append(item);
  thread.scrollTop = thread.scrollHeight;
  return item;
};

const showAnswer = (bubble, answer, { latency_ms: milliseconds, model }, note, page) => {
  bubble.classList.remove('pending');
  bubble.querySelector('.chat-text').textContent = answer;

  const footer = document.createElement('div');
  footer.className = 'chat-footer';

  // Small speaker toggle below the reply so the user can silence or replay it anytime.
  const speakBtn = document.createElement('button');
  speakBtn.type = 'button';
  speakBtn.className = 'chat-speak-btn';
  if (activeSpeakButton) setButtonSpeaking(activeSpeakButton, false);
  activeSpeakButton = speakBtn;
  setButtonSpeaking(speakBtn, true);

  speakBtn.addEventListener('click', () => {
    if (speakBtn.dataset.speaking === 'true') {
      page.stopSpeaking?.();
      setButtonSpeaking(speakBtn, false);
      if (activeSpeakButton === speakBtn) activeSpeakButton = null;
    } else {
      if (activeSpeakButton) setButtonSpeaking(activeSpeakButton, false);
      activeSpeakButton = speakBtn;
      setButtonSpeaking(speakBtn, true);
      page.speak(answer);
    }
  });
  footer.append(speakBtn);

  const seconds = (milliseconds / 1000).toLocaleString('ro', { maximumFractionDigits: 1 });
  const metaText = [model, `${seconds} s`, note].filter(Boolean).join(' · ');
  if (metaText) {
    const meta = document.createElement('span');
    meta.className = 'chat-meta';
    meta.textContent = metaText;
    footer.append(meta);
  }

  bubble.append(footer);
  const thread = byId('qa-messages');
  thread.scrollTop = thread.scrollHeight;
};

/** @returns {Promise<string>} the answer */
const answerQuestion = async (context, question, page) => {
  addChatMessage('user', question);
  const pendingBubble = addChatMessage('assistant', 'Caut răspunsul…', true);
  showProgress('');
  try {
    const reply = await askQuestion(context.text, question, context.imageBase64 ?? null);
    const plain = withoutMarkdown(reply.answer);
    const filterBadWords = byId('bad-words-toggle')?.checked ?? true;
    let answer = plain;
    try {
      const chunks = await prepareText(plain, { filterBadWords });
      const normalized = chunks.map((chunk) => chunk.normalized).filter(Boolean).join(' ');
      if (normalized) answer = normalized;
    } catch {
      // Fall back to plain answer if /api/prepare is unavailable.
    }
    showAnswer(pendingBubble, answer, reply, context.note, page);
    return answer;
  } catch (error) {
    pendingBubble.remove();
    throw error;
  }
};

const showVoiceButton = (isRecording) => {
  const button = byId('btn-voice');
  const label = isRecording ? 'Oprește înregistrarea' : 'Întreabă cu vocea';
  button.classList.toggle('recording', isRecording);
  button.setAttribute('aria-pressed', String(isRecording));
  button.setAttribute('aria-label', label);
  button.title = isRecording ? 'Stop' : 'Voce';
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
  const input = byId('qa-question');
  const question = input.value.trim();
  if (!question) return;
  const context = await page.readContext();
  if (!context) return;
  input.value = '';
  page.speak(await answerQuestion(context, question, page));
};

const askByVoice = async (page) => {
  // The popup closes when the browser asks for permission, so a page of its own asks for it.
  if (!(await isMicrophoneAllowed())) {
    await chrome.tabs.create({ url: 'microphone.html' });
    return;
  }
  const context = await page.readContext();
  if (!context) return;
  page.pauseReading();
  announceSpeaking(); // the other pages must be silent too, or the microphone would hear them
  showProgress('');
  const audio = await recordQuestion();
  showProgress('Ascult înregistrarea…');
  const question = await transcribeAudio(audio);
  if (!question) {
    showProgress('Nu am auzit nicio întrebare. Verifică microfonul și încearcă din nou.');
    return;
  }
  const answer = await answerQuestion(context, question, page);
  page.speak(`Ai întrebat: ${question}\n\n${answer}`); // so the listener can tell if it was misheard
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
  const form = byId('qa-form');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    runQuestion(() => askInWriting(page));
  });
  // Enter sends like a chat app; Shift+Enter inserts a new line.
  byId('qa-question').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  byId('btn-voice').addEventListener('click', () => {
    if (recording) recording.stop();
    else runQuestion(() => askByVoice(page));
  });

  return {
    setSpeaking: (isActive) => {
      if (!isActive && activeSpeakButton) {
        setButtonSpeaking(activeSpeakButton, false);
        activeSpeakButton = null;
      }
    },
  };
};
