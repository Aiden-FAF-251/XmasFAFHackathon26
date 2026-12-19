import { ErrorCode, ReaderError, errorCodeOf } from './errors.js';
import { errorMessage, messages } from './messages.js';
import { SentenceSplitter } from './sentence-splitter.js';

const MAX_PARTS_PER_RUN = 30; // some feeds never end

/**
 * @typedef {{pageId: string, tabId: number, imageUrl: string, language: string}} Capture
 *
 * @typedef {object} PageReader
 * @property {(tabId: number) => Promise<Capture>} captureCurrent captures what is on screen now
 * @property {(previous: {pageId: string, tabId: number}) => Promise<Capture>} captureNext scrolls on, then
 *   captures; fails with END_OF_PAGE or PAGE_CHANGED
 *
 * @typedef {object} Describer
 * @property {(part: {imageUrl: string, language: string, previousDescription: string},
 *   signal: AbortSignal) => AsyncIterable<string>} describe
 *
 * @typedef {object} Voice
 * @property {(text: string, options?: {language?: string}) => Promise<void>} say
 * @property {() => void} pause
 * @property {() => void} resume
 * @property {() => void} clear
 */

const newPart = (capture, { number = 1, previousDescription = '' } = {}) => ({
  ...capture,
  number,
  previousDescription,
  description: '',
  isDescribed: false,
  hasFailed: false,
  isOutdated: false,
});

/** Reads a page aloud part by part. A new command always interrupts the one before it. */
export class ReadingSession {
  #pages;
  #describer;
  #voice;
  #showText;
  #showNotice;
  #maxPartsPerRun;

  /** The part captured last. Its description is empty until some of it has been heard. */
  #part = null;
  #abort = new AbortController();
  #activity = Promise.resolve();
  #isRunningToEnd = false;
  #isPaused = false;

  /**
   * @param {{pages: PageReader, describer: Describer, voice: Voice,
   *   showText: (tabId: number, text: string) => Promise<void>,
   *   showNotice: (message: string) => void, maxPartsPerRun?: number}} dependencies
   *   showNotice is the fallback when speech itself does not work
   */
  constructor({ pages, describer, voice, showText, showNotice, maxPartsPerRun = MAX_PARTS_PER_RUN }) {
    this.#pages = pages;
    this.#describer = describer;
    this.#voice = voice;
    this.#showText = showText;
    this.#showNotice = showNotice;
    this.#maxPartsPerRun = maxPartsPerRun;
  }

  /** Reads what is on screen, or the next part if this page was already being read. */
  readNext(tabId) {
    return this.#start(async (signal) => {
      await this.#captureNextOrCurrent(tabId);
      await this.#readPart(signal);
    });
  }

  /** Starts reading to the end of the page, or pauses or resumes when already doing so. */
  toggleReadToEnd(tabId) {
    if (this.#isRunningToEnd && this.#part?.tabId === tabId) {
      this.#isPaused = !this.#isPaused;
      if (this.#isPaused) this.#voice.pause();
      else this.#voice.resume();
      return this.#activity;
    }
    return this.#start(async (signal) => {
      this.#isRunningToEnd = true;
      await this.#captureNextOrCurrent(tabId);
      await this.#readPart(signal);
      for (let count = 1; count < this.#maxPartsPerRun; count += 1) {
        signal.throwIfAborted();
        await this.#captureNext();
        await this.#readPart(signal);
      }
      signal.throwIfAborted();
      await this.#announce(messages.partLimit(this.#maxPartsPerRun));
    });
  }

  repeat() {
    return this.#start(async (signal) => {
      if (this.#part) await this.#readPart(signal);
      else await this.#announce(messages.nothingToRepeat);
    });
  }

  stop() {
    return this.#start(() => this.#announce(messages.stopped));
  }

  /** Interrupts the current activity and runs a new one once the old one has let go of the page. */
  #start(activity) {
    this.#abort.abort();
    this.#abort = new AbortController();
    this.#isRunningToEnd = false;
    this.#isPaused = false;
    this.#voice.clear();
    const { signal } = this.#abort;
    const previous = this.#activity;
    this.#activity = (async () => {
      await previous;
      if (signal.aborted) return;
      try {
        await activity(signal);
      } catch (error) {
        if (!signal.aborted) await this.#report(error);
      } finally {
        if (!signal.aborted) this.#isRunningToEnd = false;
      }
    })();
    return this.#activity;
  }

  /** Moves on only from a part that was heard, so a failed or interrupted one is never skipped. */
  async #captureNextOrCurrent(tabId) {
    const last = this.#part?.tabId === tabId ? this.#part : null;
    const isUnheard = last !== null && (last.hasFailed || last.description === '');
    if (last && !isUnheard && !last.isOutdated) {
      try {
        await this.#captureNext();
        return;
      } catch (error) {
        if (errorCodeOf(error) !== ErrorCode.PAGE_CHANGED) throw error;
      }
    }
    const capture = await this.#pages.captureCurrent(tabId);
    const isRetry = isUnheard && last.pageId === capture.pageId;
    this.#part = isRetry ? newPart(capture, last) : newPart(capture);
  }

  async #captureNext() {
    const last = this.#part;
    try {
      const capture = await this.#pages.captureNext({ pageId: last.pageId, tabId: last.tabId });
      this.#part = newPart(capture, { number: last.number + 1, previousDescription: last.description });
    } catch (error) {
      // The page may have scrolled already, so the next read must start from what it shows then.
      last.isOutdated = errorCodeOf(error) !== ErrorCode.END_OF_PAGE;
      throw error;
    }
  }

  /** Speaks the current part, asking the model only if its full description is not known yet. */
  async #readPart(signal) {
    signal.throwIfAborted();
    const part = this.#part;
    part.hasFailed = false;
    const spoken = [];
    const collect = (speech) => {
      speech.catch(() => {}); // failures are collected below, once the reply has ended
      spoken.push(speech);
    };
    const splitter = new SentenceSplitter();
    const speak = (sentences) => {
      for (const sentence of sentences) collect(this.#voice.say(sentence, { language: part.language }));
    };
    collect(this.#announce(messages.part(part.number)));
    try {
      if (part.isDescribed) {
        speak(splitter.push(part.description));
      } else {
        part.description = '';
        for await (const text of this.#describer.describe(part, signal)) {
          signal.throwIfAborted();
          part.description += text;
          speak(splitter.push(text));
        }
        part.isDescribed = true;
      }
      speak(splitter.flush());
      await this.#showText(part.tabId, part.description.trim());
    } catch (error) {
      part.hasFailed = !signal.aborted;
      throw error;
    } finally {
      // Let what was already queued finish before any error message, unless interrupted.
      const results = await Promise.allSettled(spoken);
      const failure = results.find(({ status }) => status === 'rejected');
      if (failure && !signal.aborted) {
        part.hasFailed = true;
        throw failure.reason;
      }
    }
    signal.throwIfAborted();
  }

  /** Says one of the reader's own messages, which are in English. */
  #announce(message) {
    return this.#voice.say(message, { language: 'en' });
  }

  async #report(error) {
    const code = errorCodeOf(error);
    if (code !== ErrorCode.END_OF_PAGE) console.warn('Reading stopped:', error);
    try {
      if (code === ErrorCode.NO_VOICE) throw new ReaderError(code);
      await this.#announce(errorMessage(code));
    } catch {
      this.#showNotice(errorMessage(ErrorCode.NO_VOICE));
    }
  }
}
