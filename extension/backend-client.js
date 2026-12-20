import {processText} from './modes.mjs';
// Talks to our own server on this computer. Page text never goes anywhere else.
export const BACKEND_URL = 'http://127.0.0.1:8000';

const HEALTH_TIMEOUT_MS = 5_000;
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

/** @returns {Promise<Array<{id: number, original: string, normalized: string, changes: object[]}>>} */
export const prepareText = async (text, { filterBadWords = true } = {}) => {
  const body = { text, filter_bad_words: filterBadWords };
  const settings = await globalThis.chrome?.storage?.local?.get({gemma:true,always:{}});
  if (settings) {
    body.use_gemma = settings.gemma !== false;
    body.mode = !filterBadWords ? 'off' : settings.always?.skip ? 'skip' : 'mark';
  }
  const {chunks} = await post('/api/prepare', body, PREPARE_TIMEOUT_MS, readJson);
  return chunks.map(chunk => {
    if (!chunk.normalized) return chunk;
    const result = processText(chunk.normalized, {abbr:true,filter:filterBadWords,skip:settings?.always?.skip});
    const edits = result.decisions.filter(d=>d.after!=null).map(d=>({
      from:d.before, to:d.after, source:d.action==='FILTER'?'filter':'rost'
    }));
    return {...chunk, normalized:result.text, changes:[...(chunk.changes||[]),...edits]};
  }).filter(chunk=>chunk.normalized?.trim()!=='' );
};

/** @returns {Promise<Blob>} the sentence as WAV audio */
export const speakText = (text) =>
  post('/api/speak', { text }, SPEAK_TIMEOUT_MS, (response) => response.blob());

/** @returns {Promise<{answer: string, latency_ms: number, model: string}>} */
export async function reduceDocument(text, question, ask, progress) {
  let pass=0;
  while (text.length>3500) {
    const parts=[];
    pass++;
    for(let i=0;i<text.length;i+=3200) {
      progress?.('Etapa '+pass+' · fragmentul '+(parts.length+1)+' din '+Math.ceil(text.length/3200));
      const res=await ask(text.slice(i,i+3200),'Reține în două propoziții informațiile relevante, numele și cifrele pentru cerința: '+question.slice(0,600));
      if(!res.answer?.trim()) throw new BackendError('failed','empty summary');
      parts.push(res.answer.trim());
    }
    const reduced=parts.join('\n');
    if(reduced.length>=text.length) throw new BackendError('failed','summary did not shrink');
    text=reduced;
  }
  return text;
}

export const askQuestion = async (pageText, question, progressOrImage = null, imageBase64 = null) => {
  const progress = typeof progressOrImage === 'function' ? progressOrImage : null;
  const img = typeof progressOrImage === 'string' ? progressOrImage : imageBase64;
  const ask = (text, q, withImg = null) => {
    const body = { page_text: text, question: q };
    if (withImg) body.image_base64 = withImg;
    return post('/api/ask', body, ASK_TIMEOUT_MS, readJson);
  };
  const context = await reduceDocument(pageText, question, ask, progress);
  progress?.('Pregătesc răspunsul…');
  return ask(context, question, img);
};

/** @param {Blob} audio a spoken question @returns {Promise<string>} its text, '' if nothing was said */
export const transcribeAudio = async (audio) => {
  const body = new FormData();
  body.append('file', audio, audio.name || 'question.webm');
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
