import { ErrorCode, ReaderError, errorCodeOf } from './errors.js';
import { errorMessage, messages } from './messages.js';
import { SentenceSplitter } from './sentence-splitter.js';

const MAX_PARTS_PER_RUN = 30; // some feeds never end

/**
 * @typedef {{type: 'text', text: string} | {type: 'image', imageUrl: string, label: string}} Block
 *   imageUrl is '' if the browser could not take a picture
 * @typedef {{pageId: string, tabId: number, title: string, language: string, blocks: Block[]}} Capture
 *
 * @typedef {object} PageReader
 * @property {(tabId: number) => Promise<Capture>} captureCurrent captures what is on screen now
 * @property {(previous: {pageId: string, tabId: number}) => Promise<Capture>} captureNext scrolls on, then
 *   captures; fails with END_OF_PAGE or PAGE_CHANGED
 *
 * @typedef {object} Describer
 * @property {(image: {imageUrl: string, label: string, pageTitle: string, language: string},
 *   signal: AbortSignal) => AsyncIterable<string>} describe
 *
 * @typedef {object} Voice
 * @property {(text: string, options?: {language?: string}) => Promise<void>} say
 * @property {() => void} pause
 * @property {() => void} resume
 * @property {() => void} clear
 */

const newPart = (capture, number = 1) => ({
  ...capture,
  number,
  description: '', // the text and image descriptions so far
  isHeard: false,
  isComplete: false,
  hasFailed: false,
  isOutdated: false,
});

/** Whole lines, because only the voice knows that "art. 1" is not the end of a sentence. */
const speakText = (text, speak) => {
  const lines = text.split('\n');
  speak(lines.filter((line) => /[\p{L}\p{N}]/u.test(line))); // drops lines such as "_____"
};

/** Reads a page aloud part by part. A new command always interrupts the one before it. */
export class ReadingSession {
  #pages;
  #describer;
  #voice;
  #showText;
  #showNotice;
  #maxPartsPerRun;

  /** The part captured last. */
  #part = null;
  #abort = new AbortController();
  #activity = Promise.resolve();
  #runningTabId = null;
  #isPaused = false;
  #resumeWaiter = null;

  /**
   * @param {{pages: PageReader, describer: Describer, voice: Voice,
   *   showText: (text: string, language: string) => Promise<void>,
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
      await this.#captureNextOrCurrent(tabId, signal);
      await this.#readPart(signal);
    });
  }

  /** Starts reading to the end of the page, or pauses or resumes when already doing so. */
  toggleReadToEnd(tabId) {
    if (this.#runningTabId === tabId) {
      this.#isPaused = !this.#isPaused;
      if (this.#isPaused) {
        this.#voice.pause();
      } else {
        this.#voice.resume();
        this.#resumeWaiter?.();
        this.#resumeWaiter = null;
      }
      return this.#activity;
    }
    return this.#start(
      async (signal) => {
        await this.#captureNextOrCurrent(tabId, signal);
        await this.#readPart(signal);
        for (let count = 1; count < this.#maxPartsPerRun; count += 1) {
          await this.#waitIfPaused(signal);
          signal.throwIfAborted();
          await this.#captureNext(signal);
          await this.#readPart(signal);
        }
        await this.#waitIfPaused(signal);
        signal.throwIfAborted();
        await this.#announce(messages.partLimit(this.#maxPartsPerRun));
      },
      { runningTabId: tabId },
    );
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

  /** Stops without a word, because something else is about to speak. */
  interrupt() {
    return this.#start(async () => {});
  }

  /** Interrupts the current activity and runs a new one once the old one has let go of the page. */
  #start(activity, { runningTabId = null } = {}) {
    this.#abort.abort();
    this.#abort = new AbortController();
    this.#runningTabId = runningTabId;
    this.#isPaused = false;
    this.#resumeWaiter?.();
    this.#resumeWaiter = null;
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
        if (!signal.aborted) this.#runningTabId = null;
      }
    })();
    return this.#activity;
  }

  async #waitIfPaused(signal) {
    if (!this.#isPaused || signal.aborted) return;
    await new Promise((resolve) => {
      const done = () => {
        signal.removeEventListener('abort', done);
        if (this.#resumeWaiter === done) this.#resumeWaiter = null;
        resolve();
      };
      this.#resumeWaiter = done;
      signal.addEventListener('abort', done, { once: true });
    });
  }

  /** Moves on only from a part that was heard, so a failed or interrupted one is never skipped. */
  async #captureNextOrCurrent(tabId, signal) {
    signal.throwIfAborted();
    const last = this.#part?.tabId === tabId ? this.#part : null;
    const isUnheard = last !== null && (last.hasFailed || !last.isHeard);
    if (last && !isUnheard && !last.isOutdated) {
      try {
        await this.#captureNext(signal);
        return;
      } catch (error) {
        if (signal.aborted || errorCodeOf(error) !== ErrorCode.PAGE_CHANGED) throw error;
      }
    }
    const capture = await this.#pages.captureCurrent(tabId);
    signal.throwIfAborted();
    const isSamePage = last !== null && last.pageId === capture.pageId;
    const number = isSamePage ? (isUnheard ? last.number : last.number + 1) : 1;
    this.#part = newPart(capture, number);
  }

  async #captureNext(signal) {
    signal.throwIfAborted();
    const last = this.#part;
    try {
      const capture = await this.#pages.captureNext({ pageId: last.pageId, tabId: last.tabId });
      signal.throwIfAborted();
      this.#part = newPart(capture, last.number + 1);
    } catch (error) {
      // The page may have scrolled already, so the next read must start from what it shows then.
      last.isOutdated = errorCodeOf(error) !== ErrorCode.END_OF_PAGE;
      throw error;
    }
  }

  /** Speaks the current part, asking the model only about images it has not described yet. */
  async #readPart(signal) {
    signal.throwIfAborted();
    const part = this.#part;
    part.hasFailed = false;
    const spoken = [];
    const collect = (speech) => {
      speech.catch(() => {}); // failures are collected below, once the reply has ended
      spoken.push(speech);
    };
    const speak = (texts, language = part.language) => {
      signal.throwIfAborted(); // a reply may end just after the listener pressed stop
      for (const text of texts) collect(this.#voice.say(text, { language }));
    };
    collect(this.#announce(messages.part(part.number)));
    try {
      if (part.isComplete) speakText(part.description, speak);
      else await this.#readBlocks(part, speak, signal);
      part.isHeard = true;
      await this.#showText(part.description.trim(), part.language);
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

  /** Reads text as it is and has the model describe images. Text is read even if the model fails. */
  async #readBlocks(part, speak, signal) {
    part.description = '';
    let modelError = null;
    if (part.blocks.length === 0) speak([messages.nothingNew], 'ro');
    for (const block of part.blocks) {
      signal.throwIfAborted();
      if (block.type === 'text') {
        part.description += `${block.text}\n\n`;
        speakText(block.text, speak);
      } else if (modelError || !block.imageUrl) {
        speak([messages.imageFailed], 'ro'); // no need to wait for the same failure again
        part.description += `${messages.imageFailed}\n\n`;
      } else {
        await this.#showText(part.description.trim(), part.language);
        modelError = await this.#readImage(part, block, speak, signal);
      }
      part.isHeard = true;
    }
    part.isComplete = modelError === null; // otherwise repeat asks the model again
    if (part.isComplete) part.blocks = []; // release cropped image data URLs once no longer needed
  }

  /** @returns {Promise<Error | null>} why the image could not be described, if it could not */
  async #readImage(part, { imageUrl, label }, speak, signal) {
    const image = { imageUrl, label, pageTitle: part.title, language: part.language };
    const splitter = new SentenceSplitter();
    try {
      for await (const text of this.#describer.describe(image, signal)) {
        signal.throwIfAborted();
        part.description += text;
        speak(splitter.push(text));
      }
      speak(splitter.flush());
      part.description += '\n\n';
      return null;
    } catch (error) {
      if (signal.aborted || !(error instanceof ReaderError)) throw error;
      console.warn('Image not described:', error);
      speak(splitter.flush());
      speak([messages.imageFailed, errorMessage(error.code)], 'ro');
      part.description += `${messages.imageFailed}\n\n`;
      return error;
    }
  }

  /** Says one of the reader's own messages, which are in Romanian. */
  #announce(message) {
    return this.#voice.say(message, { language: 'ro' });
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
