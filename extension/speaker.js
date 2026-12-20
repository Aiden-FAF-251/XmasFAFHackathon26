import { ErrorCode, ReaderError } from './errors.js';

const FIRST_START_TIMEOUT_MS = 2_000;
const SECOND_START_TIMEOUT_MS = 5_000; // longer, in case the voice is just slow to load
// A sentence that takes longer than this counts as stuck. Slower than real voices at normal rate.
const STUCK_BASE_MS = 10_000;
const STUCK_MS_PER_CHARACTER = 250;
const VOICES_TIMEOUT_MS = 2_000;

const clampRate = (rate) => (Number.isFinite(rate) && rate > 0 ? Math.min(Math.max(rate, 0.5), 4) : 1);

const baseLanguage = (tag) => tag.toLowerCase().split(/[-_]/u)[0];

/** Online voices send the text to another computer, so only voices on this one may be used. */
export const onlyLocal = (voices) => voices.filter(({ localService }) => localService);

/**
 * Picks the chosen voice if it fits the language, else the best one for that language.
 * @returns {SpeechSynthesisVoice | undefined} undefined if this computer has no voice of its own, or
 *   none for Romanian, which nobody understands when an English voice reads it
 */
export const pickVoice = (allVoices, { language, voiceName }) => {
  const voices = onlyLocal(allVoices);
  const speaksLanguage = (voice) => !language || baseLanguage(voice.lang) === baseLanguage(language);
  const chosen = voices.find(({ name }) => name === voiceName);
  if (chosen && speaksLanguage(chosen)) return chosen;
  const score = (voice) =>
    Number(voice.default) * 2 +
    Number(voice.lang.toLowerCase() === language?.toLowerCase());
  const candidates = voices.filter(speaksLanguage).sort((a, b) => score(b) - score(a));
  if (candidates.length === 0 && language === 'ro') return undefined;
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
    this.#current?.cancel?.(); // clear any active timer so it cannot cut off a later sentence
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
    const { voiceName, rate } = this.#getSettings();
    const voice = pickVoice(voices, { language, voiceName });
    if (!voice) throw new ReaderError(ErrorCode.NO_VOICE);
    const settings = { voice, lang: voice.lang, rate: clampRate(rate) };
    const wasSpoken = await this.#play(text, settings, attempt, FIRST_START_TIMEOUT_MS);
    // Cancelling the sentence before can also drop this one, so it gets a second chance.
    if (wasSpoken || this.#current !== attempt) return;
    this.#engine.cancel(); // or a slow first try could be heard as well
    if (await this.#play(text, settings, attempt, SECOND_START_TIMEOUT_MS)) return;
    throw new ReaderError(ErrorCode.NO_VOICE, 'speech did not start');
  }

  /** @returns {Promise<boolean>} false if the engine dropped it; rejects if speech does not work */
  #play(text, settings, attempt, startTimeout) {
    const utterance = Object.assign(this.#createUtterance(text), settings);
    attempt.utterance = utterance; // a collected utterance never reports its end
    return new Promise((resolve, reject) => {
      let timer;
      let settled = false;
      const finish = (settle, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        settle(value);
      };
      attempt.cancel = () => finish(resolve, false);
      timer = setTimeout(() => finish(resolve, false), startTimeout); // dropped without any event
      utterance.onstart = () => {
        if (settled) return;
        clearTimeout(timer);
        // Some voices never report that they have finished, which would hold up the queue forever.
        timer = setTimeout(() => {
          finish(resolve, true); // before cancelling, which reports an error for this utterance
          this.#engine.cancel();
        }, STUCK_BASE_MS + (text.length * STUCK_MS_PER_CHARACTER) / settings.rate);
      };
      utterance.onend = () => finish(resolve, true);
      utterance.onerror = ({ error }) => {
        if (error === 'canceled' || error === 'interrupted') finish(resolve, false);
        else finish(reject, new ReaderError(ErrorCode.NO_VOICE, error));
      };
      this.#engine.speak(utterance);
    });
  }

  /** Voices load in the background the first time they are asked for. */
  async #loadVoices() {
    const voices = this.#engine.getVoices();
    if (voices.length > 0) return voices;
    await new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.#engine.removeEventListener?.('voiceschanged', done);
        resolve();
      };
      const timer = setTimeout(done, VOICES_TIMEOUT_MS);
      this.#engine.addEventListener('voiceschanged', done, { once: true });
    });
    return this.#engine.getVoices();
  }
}
