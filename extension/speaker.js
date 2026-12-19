import { ErrorCode, ReaderError } from './errors.js';

const START_TIMEOUT_MS = 5_000;
const MAX_MS_PER_CHARACTER = 400; // at normal rate; several times slower than any voice
const VOICES_TIMEOUT_MS = 2_000;

const baseLanguage = (tag) => tag.toLowerCase().split(/[-_]/u)[0];

/** Picks the chosen voice if it fits the language, else the best system voice for that language. */
export const pickVoice = (voices, { language, voiceName }) => {
  const speaksLanguage = (voice) => !language || baseLanguage(voice.lang) === baseLanguage(language);
  const chosen = voices.find(({ name }) => name === voiceName);
  if (chosen && speaksLanguage(chosen)) return chosen;
  const score = (voice) =>
    Number(voice.localService) * 4 +
    Number(voice.default) * 2 +
    Number(voice.lang.toLowerCase() === language?.toLowerCase());
  const candidates = voices.filter(speaksLanguage).sort((a, b) => score(b) - score(a));
  return candidates[0] ?? chosen ?? voices.find((voice) => voice.default) ?? voices[0];
};

/**
 * A speech queue. Pausing silences the current sentence and resuming starts it again,
 * because the engine's own pause does not work with every voice and system.
 */
export class Speaker {
  #getSettings;
  #engine;
  #createUtterance;
  #queue = [];
  #isPaused = false;
  #current = null;

  /**
   * @param {{getSettings: () => {voiceName: string, rate: number}, engine?: SpeechSynthesis,
   *   createUtterance?: (text: string) => SpeechSynthesisUtterance}} dependencies
   */
  constructor({
    getSettings,
    engine = globalThis.speechSynthesis,
    createUtterance = (text) => new SpeechSynthesisUtterance(text),
  }) {
    this.#getSettings = getSettings;
    this.#engine = engine;
    this.#createUtterance = createUtterance;
  }

  /**
   * Adds a sentence to the queue.
   * @returns {Promise<void>} settles when it has been spoken or cleared; rejects if speech does not work
   */
  say(text, { language = '' } = {}) {
    const { promise, resolve, reject } = Promise.withResolvers();
    this.#queue.push({ text, language, resolve, reject });
    this.#advance();
    return promise;
  }

  pause() {
    this.#isPaused = true;
    this.#silence();
  }

  resume() {
    this.#isPaused = false;
    this.#advance();
  }

  /** Silences speech, empties the queue and leaves the paused state. */
  clear() {
    const dropped = this.#queue;
    this.#queue = [];
    this.#isPaused = false;
    this.#silence();
    for (const { resolve } of dropped) resolve();
  }

  #silence() {
    this.#current = null;
    this.#engine.cancel();
  }

  async #advance() {
    if (this.#isPaused || this.#current || this.#queue.length === 0) return;
    const [item] = this.#queue;
    const attempt = {};
    this.#current = attempt;
    let error = null;
    try {
      await this.#utter(item, attempt);
    } catch (failure) {
      error = failure;
    }
    if (this.#current !== attempt) return; // paused or cleared meanwhile
    this.#current = null;
    if (error) {
      // Speech itself is broken, so waiting for the rest to fail one by one would only add delay.
      const failed = this.#queue;
      this.#queue = [];
      for (const { reject } of failed) reject(error);
      return;
    }
    this.#queue.shift();
    item.resolve();
    this.#advance();
  }

  async #utter({ text, language }, attempt) {
    const voices = await this.#loadVoices();
    if (this.#current !== attempt) return;
    if (voices.length === 0) throw new ReaderError(ErrorCode.NO_VOICE);
    const { voiceName, rate } = this.#getSettings();
    const utterance = this.#createUtterance(text);
    utterance.voice = pickVoice(voices, { language, voiceName });
    utterance.lang = utterance.voice.lang;
    utterance.rate = rate;
    attempt.utterance = utterance; // a collected utterance never reports its end
    await new Promise((resolve, reject) => {
      const fail = (detail) => reject(new ReaderError(ErrorCode.NO_VOICE, detail));
      let timer = setTimeout(() => fail('speech did not start'), START_TIMEOUT_MS);
      utterance.onstart = () => {
        clearTimeout(timer);
        // Some voices never report that they have finished, which would hold up the queue forever.
        timer = setTimeout(() => {
          resolve(); // before cancelling, which reports an error for this utterance
          this.#engine.cancel();
        }, START_TIMEOUT_MS + (text.length * MAX_MS_PER_CHARACTER) / rate);
      };
      utterance.onend = () => {
        clearTimeout(timer);
        resolve();
      };
      utterance.onerror = ({ error }) => {
        clearTimeout(timer);
        fail(error);
      };
      this.#engine.speak(utterance);
    });
  }

  /** Voices load in the background the first time they are asked for. */
  async #loadVoices() {
    const voices = this.#engine.getVoices();
    if (voices.length > 0) return voices;
    await new Promise((resolve) => {
      this.#engine.addEventListener('voiceschanged', resolve, { once: true });
      setTimeout(resolve, VOICES_TIMEOUT_MS);
    });
    return this.#engine.getVoices();
  }
}
