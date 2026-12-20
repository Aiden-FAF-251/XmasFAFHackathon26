import { processText } from './modes.mjs';
import { Player } from './player.js';
import { SentenceSplitter } from './sentence-splitter.js';

/**
 * Everything is read as Romanian, except text that is mostly in Cyrillic letters, which our voice
 * cannot read. The language a page declares is not used: Romanian sites often say they are in English.
 */
const languageOf = (text) => {
  const cyrillic = text.match(/\p{Script=Cyrillic}/gu)?.length ?? 0;
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  return cyrillic > latin ? 'ru' : 'ro';
};

const splitSentences = (text) => {
  const splitter = new SentenceSplitter();
  return [...splitter.push(text), ...splitter.flush()];
};

/**
 * A speech queue with the same methods as Speaker. Romanian text is corrected and spoken by our
 * local server. Russian text, and everything while the server is off, go to the browser's voice.
 */
export class RomanianVoice {
  #prepare;
  #player;
  #browserVoice;
  #getSettings;
  #queue = [];
  #current = null;
  #isPaused = false;
  #onPlayed = () => {};

  /**
   * @param {{prepare: (text: string, options: object) => Promise<object[]>,
   *   speak: (text: string) => Promise<Blob>, browserVoice: import('./speaker.js').Speaker,
   *   getSettings: () => {rate: number, filterBadWords: boolean}, audio?: HTMLAudioElement}} options
   */
  constructor({ prepare, speak, browserVoice, getSettings, audio }) {
    this.#prepare = prepare;
    this.#browserVoice = browserVoice;
    this.#getSettings = getSettings;
    this.#player = new Player({
      speak,
      audio,
      onChange: (state) => {
        if (['ended', 'error'].includes(state.status)) this.#onPlayed(state);
      },
    });
  }

  /**
   * Adds a text of any length to the queue.
   * @returns {Promise<void>} settles when it has been spoken or cleared; rejects if speech does not work
   */
  say(text) {
    const language = languageOf(text);
    const { promise, resolve, reject } = Promise.withResolvers();
    // Corrected now, not when its turn comes, so there is no gap between paragraphs.
    const chunks = language === 'ro' ? this.#correct(text) : null;
    this.#queue.push({ text, language, chunks, resolve, reject });
    this.#advance();
    return promise;
  }

  pause() {
    this.#isPaused = true;
    this.#player.pause();
    this.#browserVoice.pause();
  }

  resume() {
    this.#isPaused = false;
    this.#player.play();
    this.#browserVoice.resume();
    this.#advance();
  }

  /** Silences speech, empties the queue and leaves the paused state. */
  clear() {
    const dropped = this.#queue;
    this.#queue = [];
    this.#current = null;
    this.#isPaused = false;
    this.#player.stop();
    this.#browserVoice.clear();
    for (const { resolve } of dropped) resolve();
  }

  /** @returns {Promise<object[] | null>} null if the server cannot help */
  async #correct(text) {
    try {
      return await this.#prepare(text, { filterBadWords: this.#getSettings().filterBadWords });
    } catch (error) {
      console.warn('Using the browser voice:', error);
      return null;
    }
  }

  async #advance() {
    if (this.#isPaused || this.#current || this.#queue.length === 0) return;
    const [item] = this.#queue;
    this.#current = item;
    try {
      await this.#speakItem(item);
    } catch (error) {
      if (this.#current !== item) return;
      // Speech itself is broken, so the rest would only fail one by one.
      const failed = this.#queue;
      this.#queue = [];
      this.#current = null;
      for (const { reject } of failed) reject(error);
      return;
    }
    if (this.#current !== item) return; // cleared meanwhile
    this.#current = null;
    this.#queue.shift();
    item.resolve();
    this.#advance();
  }

  async #speakItem(item) {
    const chunks = await item.chunks;
    if (this.#current !== item) return;
    const unread = chunks ? await this.#playChunks(chunks) : item.text;
    if (this.#current !== item) return;
    const safeText = this.#getSettings().filterBadWords
      ? processText(unread, { abbr: false, filter: true, skip:this.#getSettings().filterSkip }).text
      : unread;
    const sentences = splitSentences(safeText);
    await Promise.all(
      sentences.map((sentence) => this.#browserVoice.say(sentence, { language: item.language })),
    );
  }

  /** @returns {Promise<string>} what was left unread because the server stopped working */
  async #playChunks(chunks) {
    if (chunks.length === 0) return '';
    const played = new Promise((resolve) => {
      this.#onPlayed = resolve;
    });
    this.#player.setSpeed(this.#getSettings().rate);
    this.#player.load(chunks);
    if (!this.#isPaused) this.#player.play(); // otherwise resume() starts it
    const { status, index } = await played;
    this.#player.stop(); // or resume() would play it again
    if (status === 'ended') return '';
    return chunks.slice(index).map(({ original }) => original).join('\n');
  }
}
