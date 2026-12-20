// Talks to our own server on this computer. Page text never goes anywhere else.
export const BACKEND_URL = 'http://127.0.0.1:8000';

const HEALTH_TIMEOUT_MS = 5_000;
const EXTRACT_TIMEOUT_MS = 15_000; // fast heuristic + optional local Gemma 4 block selection
const PREPARE_TIMEOUT_MS = 60_000; // a whole law is long
const SPEAK_TIMEOUT_MS = 30_000;
const TRANSCRIBE_TIMEOUT_MS = 60_000; // the first question also loads the speech model
const ASK_TIMEOUT_MS = 130_000; // the server itself waits up to 120 seconds for the model

export class BackendError extends Error {
  /**
   * @param {'server-off' | 'timeout' | 'no-recognition' | 'failed'} code
   * @param {string} detail technical detail for the console
   * @param {number} [status] the HTTP status, if the server replied
   */
  constructor(code, detail, status) {
    super(detail);
    this.name = 'BackendError';
    this.code = code;
    this.status = status;
  }
}

/** Sends a request and reads the reply with readBody. Every failure becomes a BackendError. */
const send = async (path, options, timeout, readBody) => {
  try {
    const response = await fetch(BACKEND_URL + path, {
      ...options,
      signal: AbortSignal.timeout(timeout),
      redirect: 'error', // a redirect could send page text to another computer
      credentials: 'omit',
    });
    if (!response.ok) {
      throw new BackendError('failed', `HTTP ${response.status}: ${await response.text()}`, response.status);
    }
    return await readBody(response);
  } catch (error) {
    if (error instanceof BackendError) throw error;
    if (error.name === 'TimeoutError') throw new BackendError('timeout', `${path} took too long`);
    // fetch reports an unreachable server as a TypeError
    throw new BackendError(error instanceof TypeError ? 'server-off' : 'failed', String(error));
  }
};

const post = (path, body, timeout, readBody) =>
  send(
    path,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    timeout,
    readBody,
  );

const readJson = (response) => response.json();

/** @returns {Promise<object>} which parts of the server are ready */
export const checkHealth = () => send('/api/health', {}, HEALTH_TIMEOUT_MS, readJson);

/** @returns {Promise<{keep_ids: number[], dropped_ids: number[], used_ai: boolean, model: string | null, latency_ms: number}>} */
export const extractArticle = ({ title = '', url = '', blocks = [], useAi = true }) =>
  post('/api/extract', { title, url, blocks, use_ai: useAi }, EXTRACT_TIMEOUT_MS, readJson);

/** @returns {Promise<Array<{id: number, original: string, normalized: string, changes: object[]}>>} */
export const prepareText = async (text, { filterBadWords = true } = {}) => {
  const body = { text, filter_bad_words: filterBadWords };
  return (await post('/api/prepare', body, PREPARE_TIMEOUT_MS, readJson)).chunks;
};

/** @returns {Promise<Blob>} the sentence as WAV audio */
export const speakText = (text) =>
  post('/api/speak', { text }, SPEAK_TIMEOUT_MS, (response) => response.blob());

/** @returns {Promise<{answer: string, latency_ms: number, model: string}>} */
export const askQuestion = (pageText, question) =>
  post('/api/ask', { page_text: pageText, question }, ASK_TIMEOUT_MS, readJson);

/** @param {Blob} audio a spoken question @returns {Promise<string>} its text, '' if nothing was said */
export const transcribeAudio = async (audio) => {
  const body = new FormData();
  body.append('file', audio, 'question.webm');
  body.append('language', 'ro');
  try {
    return (await send('/api/transcribe', { method: 'POST', body }, TRANSCRIBE_TIMEOUT_MS, readJson)).text;
  } catch (error) {
    if (error.status === 400) return ''; // the button was pressed twice quickly, so there is no sound
    // Speech recognition is optional: 501 means no package, 503 no downloaded model.
    if ([501, 503].includes(error.status)) throw new BackendError('no-recognition', error.message);
    throw error;
  }
};
