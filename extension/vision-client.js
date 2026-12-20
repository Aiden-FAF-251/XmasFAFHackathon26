import { ErrorCode, ReaderError } from './errors.js';
import { COPY_PROMPT, KIND_PROMPT, buildPrompt } from './prompt.js';
import { parseLocalServerUrl } from './settings.js';

const FIRST_REPLY_TIMEOUT_MS = 120_000; // the server may have to load the model first
const NEXT_CHUNK_TIMEOUT_MS = 30_000;
const LIST_TIMEOUT_MS = 10_000;
const MAX_KIND_TOKENS = 10; // one word
const MAX_REPLY_TOKENS = 1500; // enough for an image full of text

/** Talks to a local server with an OpenAI-style API, such as LM Studio or Ollama. */
export class VisionClient {
  #getSettings;
  #fetch;

  /**
   * @param {{getSettings: () => {serverUrl: string, model: string}, fetch?: typeof fetch}} dependencies
   */
  constructor({ getSettings, fetch = (...args) => globalThis.fetch(...args) }) {
    this.#getSettings = getSettings;
    this.#fetch = fetch;
  }

  /**
   * Streams the text of an image that is only text, or else a description of it.
   * @param {{imageUrl: string, label?: string, pageTitle?: string, language?: string}} image
   * @param {AbortSignal} signal
   * @returns {AsyncGenerator<string>}
   */
  async *describe({ imageUrl, ...context }, signal) {
    const deadline = new Deadline(signal);
    try {
      deadline.restart(FIRST_REPLY_TIMEOUT_MS);
      const model = await this.#resolveModel(deadline.signal);
      let kind = '';
      for await (const text of this.#ask({ model, imageUrl, prompt: KIND_PROMPT, maxTokens: MAX_KIND_TOKENS }, deadline)) {
        kind += text;
      }
      const prompt = /^\W*text\b/iu.test(kind) ? COPY_PROMPT : buildPrompt(context);
      let hasText = false;
      for await (const text of this.#ask({ model, imageUrl, prompt, maxTokens: MAX_REPLY_TOKENS }, deadline)) {
        hasText ||= text.trim() !== '';
        yield text;
      }
      if (!hasText) throw new ReaderError(ErrorCode.MODEL_FAILED, 'empty reply');
    } catch (error) {
      throw deadline.explain(error);
    } finally {
      deadline.clear();
    }
  }

  /** Asks the model one thing about an image and yields its reply in pieces. */
  async *#ask({ model, imageUrl, prompt, maxTokens }, deadline) {
    const content = [
      { type: 'text', text: prompt },
      { type: 'image_url', image_url: { url: imageUrl } },
    ];
    const body = {
      model,
      stream: true,
      temperature: 0, // copying text needs no variety
      max_tokens: maxTokens,
      messages: [{ role: 'user', content }],
    };
    const response = await this.#requestReply(body, deadline.signal);
    for await (const text of readReplyText(response.body)) {
      if (!text) continue; // hidden reasoning must not keep the listener waiting forever
      deadline.restart(NEXT_CHUNK_TIMEOUT_MS);
      yield text;
    }
  }

  /** @returns {Promise<string[]>} ids of the models that may be able to see images */
  async listModels() {
    const signal = AbortSignal.timeout(LIST_TIMEOUT_MS);
    try {
      return await this.#fetchModels(signal);
    } catch (error) {
      throw error instanceof ReaderError ? error : new ReaderError(ErrorCode.SERVER_FAILED, String(error));
    }
  }

  async #fetchModels(signal) {
    // LM Studio says which models can see; the standard endpoint does not.
    const detailed = await this.#send('/api/v0/models', { signal });
    if (detailed.ok) {
      const data = (await detailed.json().catch(() => null))?.data; // other servers may send a web page
      if (Array.isArray(data)) {
        return data
          .filter(({ type }) => type === 'vlm')
          .sort((a, b) => Number(b.state === 'loaded') - Number(a.state === 'loaded'))
          .map(({ id }) => id);
      }
    }
    const standard = await this.#send('/v1/models', { signal });
    await assertOk(standard, ErrorCode.SERVER_FAILED);
    const { data } = await standard.json();
    return (data ?? []).map(({ id }) => id).filter((id) => !/embed/i.test(id));
  }

  async #resolveModel(signal) {
    const { model } = this.#getSettings();
    if (model) return model;
    const [firstModel] = await this.#fetchModels(signal);
    if (!firstModel) throw new ReaderError(ErrorCode.NO_VISION_MODEL);
    return firstModel;
  }

  /** Asks for no hidden reasoning, which delays speech by many seconds; not every server knows the option. */
  async #requestReply(body, signal) {
    const post = (payload) =>
      this.#send('/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
      });
    const quick = await post({ ...body, reasoning_effort: 'none' });
    const response = [400, 422].includes(quick.status) ? await post(body) : quick;
    await assertOk(response, ErrorCode.MODEL_FAILED);
    return response;
  }

  async #send(path, options) {
    const origin = parseLocalServerUrl(this.#getSettings().serverUrl);
    if (!origin) throw new ReaderError(ErrorCode.SERVER_UNREACHABLE, 'server address is not local');
    try {
      // A redirect could send the image to another computer, so it counts as a failure.
      return await this.#fetch(origin + path, { ...options, redirect: 'error', credentials: 'omit' });
    } catch (error) {
      if (options.signal.aborted) throw error;
      throw new ReaderError(ErrorCode.SERVER_UNREACHABLE, String(error));
    }
  }
}

const assertOk = async (response, failureCode) => {
  if (response.ok) return;
  const code = response.status === 403 ? ErrorCode.SERVER_REFUSED : failureCode;
  throw new ReaderError(code, `HTTP ${response.status}: ${await response.text()}`);
};

/** Yields whole lines, including a last one without a line break. */
async function* readLines(body) {
  let buffer = '';
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    yield* lines;
  }
  yield buffer;
}

/** Reads server-sent events and yields each piece of reply text ('' for events without any). */
async function* readReplyText(body) {
  for await (const line of readLines(body)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice('data:'.length).trim();
    if (data === '[DONE]') return;
    if (!data) continue;
    const event = JSON.parse(data);
    if (event.error) throw new ReaderError(ErrorCode.MODEL_FAILED, JSON.stringify(event.error));
    yield event.choices?.[0]?.delta?.content ?? '';
  }
}

/** Aborts when the caller does, or when the server stays silent for too long. */
class Deadline {
  #timer;
  #timeout = new AbortController();
  #callerSignal;

  constructor(callerSignal) {
    this.#callerSignal = callerSignal;
    this.signal = AbortSignal.any([callerSignal, this.#timeout.signal]);
  }

  restart(milliseconds) {
    this.clear();
    this.#timer = setTimeout(() => this.#timeout.abort(), milliseconds);
  }

  clear() {
    clearTimeout(this.#timer);
  }

  explain(error) {
    if (this.#callerSignal.aborted || error instanceof ReaderError) return error;
    if (this.#timeout.signal.aborted) return new ReaderError(ErrorCode.MODEL_TIMEOUT);
    return new ReaderError(ErrorCode.MODEL_FAILED, String(error));
  }
}
