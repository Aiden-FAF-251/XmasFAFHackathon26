import { BackendError } from './backend-client.js';
import { errorCodeOf } from './errors.js';
import { errorMessage, messages } from './messages.js';
import { Player } from './player.js';

const NO_PAGE = { key: '', selection: '', blocks: [] };
const MAX_TEXT_LENGTH = 500_000; // the server accepts no more per /api/prepare call
/** A sentence that needs no correction. */
const toChunk = (text) => ({ original: text, normalized: text, changes: [] });
const ACTIVE = ['preparing', 'loading', 'playing'];

/**
 * Reads the text of one web page: has the server correct it, then plays it. Pictures are described
 * shortly before their turn comes.
 * @typedef {{key: string, selection: string, blocks: object[]}} Page key tells pages apart; selection
 *   is '' when the whole page is read; blocks are texts and pictures, as in content.js
 */
export class PagePlayer {
  #player;
  #prepare;
  #describe;
  #filter;
  #onChange;
  #page = NO_PAGE;
  #descriptions = new Map(); // picture → its description, finished or on its way
  #finished = new Set(); // pictures whose description is in the list of sentences
  #description = new AbortController(); // cancels the one on its way
  #saidReason = ''; // why a picture could not be described, said once per page
  #hasFailedPicture = false;
  #filterBadWords = true;
  #isPreparing = false;
  #error = null;
  #turn = 0; // grows with every command, so late sentences from an older page are ignored

  /**
   * @param {{prepare: (text: string, options: {filterBadWords: boolean}) => Promise<object[]>,
   *   speak: (text: string) => Promise<Blob>, onChange: (state: object) => void,
   *   describe?: (picture: object, page: Page, signal: AbortSignal) => Promise<string>,
   *   filter?: (page: Page) => Promise<{blocks: object[]}>,
   *   audio?: HTMLAudioElement}} options describe is needed only for pages with pictures
   */
  constructor({ prepare, speak, describe, filter, onChange, audio }) {
    this.#prepare = prepare;
    this.#describe = describe;
    this.#filter = filter;
    this.#onChange = () => onChange(this.state);
    this.#player = new Player({ speak, audio, onChange: this.#onChange });
  }

  /** The player's state, plus the page it belongs to and the 'preparing' status. */
  get state() {
    const state = { ...this.#player.state, pageKey: this.#page.key, selection: this.#page.selection };
    if (this.#isPreparing) return { ...state, status: 'preparing' };
    if (this.#error) return { ...state, status: 'error', error: this.#error };
    return state;
  }

  get isActive() {
    return ACTIVE.includes(this.state.status);
  }

  /** @param {Page} page @param {{filterBadWords: boolean, speed: number}} options */
  async open(page, { filterBadWords, speed }) {
    this.#player.stop();
    this.#player.setSpeed(speed);
    this.#page = page;
    this.#description.abort(); // the model should not work on the old page any more
    this.#descriptions.clear();
    this.#finished.clear();
    this.#saidReason = '';
    this.#filterBadWords = filterBadWords;
    await this.#prepareAndLoad({ index: 0, shouldPlay: true });
  }

  play() {
    if (this.state.status === 'ended' && this.#hasFailedPicture) {
      return this.#prepareAndLoad({ index: 0, shouldPlay: true }); // the model may be running now
    }
    return this.#player.play();
  }

  pause() {
    this.#turn += 1;
    if (this.#isPreparing) {
      this.#isPreparing = false;
      this.#page = NO_PAGE; // nothing loaded yet, so play opens it again
      this.#onChange();
    }
    this.#player.pause();
  }

  next() {
    return this.#player.next();
  }

  previous() {
    return this.#player.previous();
  }

  setSpeed(speed) {
    this.#player.setSpeed(speed);
  }

  /** Switches between the raw and the corrected text and replays the sentence, to compare them. */
  async setRaw(isRaw) {
    const turn = this.#turn;
    await this.#player.setRaw(isRaw);
    if (turn === this.#turn) await this.#player.play(); // unless paused meanwhile
  }

  /** Corrects the text again and stays at the same sentence. */
  async setFilterBadWords(filterBadWords) {
    this.#filterBadWords = filterBadWords;
    if (this.#page.blocks.length === 0) return;
    const { index } = this.#player.state;
    await this.#prepareAndLoad({ index, shouldPlay: this.isActive });
  }

  #correct(text) {
    return this.#prepare(text, { filterBadWords: this.#filterBadWords });
  }

  async #toChunks(block) {
    if (block.type === 'text') return this.#correct(block.text);
    const description = this.#finished.has(block)
      ? await this.#describeInChunks(block) // keeps the number of sentences, so the place is not lost
      : [{ ...toChunk(''), isPicture: true, expand: () => this.#describeInChunks(block) }];
    // Said first, so a listener knows why there is a pause and that a model wrote what follows.
    return block.top > 0 ? description : [toChunk(messages.image), ...description];
  }

  async #describeInChunks(picture) {
    try {
      const chunks = await this.#correct(await this.#describeOnce(picture));
      this.#finished.add(picture);
      if (chunks.length > 0) return chunks;
    } catch (error) {
      if (error.name === 'AbortError' || error instanceof BackendError) throw error;
      console.warn('Picture not described:', error);
      return this.#explainFailure(errorMessage(errorCodeOf(error)));
    }
    return this.#explainFailure('');
  }

  #explainFailure(reason) {
    this.#hasFailedPicture = true;
    const texts = [messages.imageFailed];
    if (reason && reason !== this.#saidReason) texts.push(reason);
    if (reason) this.#saidReason = reason;
    return texts.map(toChunk);
  }

  /** Only the newest picture matters, so asking for one cancels another still on its way. */
  #describeOnce(picture) {
    if (!this.#descriptions.has(picture)) {
      this.#description.abort();
      this.#description = new AbortController();
      const description = this.#describe(picture, this.#page, this.#description.signal);
      this.#descriptions.set(picture, description);
      // Forget a failed one, so that it can be tried again.
      description.catch(() => {
        if (this.#descriptions.get(picture) === description) this.#descriptions.delete(picture);
      });
    }
    return this.#descriptions.get(picture);
  }

  async #prepareAndLoad({ index, shouldPlay }) {
    const turn = ++this.#turn;
    this.#player.pause();
    this.#isPreparing = true;
    this.#error = null;
    this.#hasFailedPicture = false;
    this.#onChange();
    try {
      // Run optional AI article filter inside the long-lived offscreen player so closing
      // the popup or pausing mid-request never strands or duplicates playback.
      if (this.#filter && this.#page.articleOnly && !this.#page.selection && this.#page.items?.length) {
        const filtered = await this.#filter(this.#page);
        if (turn !== this.#turn) return;
        const cleanBlocks = (filtered?.blocks?.length ? filtered.blocks : this.#page.blocks).map((block) =>
          block.type === 'text' ? { ...block, text: block.text.slice(0, MAX_TEXT_LENGTH) } : block,
        );
        // Clear items so toggling bad-words later reuses the filtered blocks without calling LLM again.
        this.#page = { ...this.#page, blocks: cleanBlocks, items: null };
      }
      const chunks = (await Promise.all(this.#page.blocks.map((block) => this.#toChunks(block)))).flat();
      if (turn !== this.#turn) return;
      this.#isPreparing = false;
      this.#player.load(chunks, index);
      if (shouldPlay) await this.#player.play();
    } catch (error) {
      if (turn !== this.#turn) return;
      console.warn('Text not prepared:', error);
      this.#isPreparing = false;
      this.#player.stop();
      this.#error = error instanceof BackendError ? error.code : 'failed';
      this.#onChange();
    }
  }
}
