import { BackendError } from './backend-client.js';
import { Player } from './player.js';

const ACTIVE = ['preparing', 'loading', 'playing'];

/**
 * Reads the text of one web page: has the server correct it, then plays it.
 * @typedef {{key: string, selection: string, text: string}} Page key tells pages apart;
 *   selection is '' when the whole page is read
 */
export class PagePlayer {
  #player;
  #prepare;
  #onChange;
  #page = { key: '', selection: '', text: '' };
  #filterBadWords = true;
  #isPreparing = false;
  #error = null;
  #turn = 0; // grows with every command, so late sentences from an older page are ignored

  /**
   * @param {{prepare: (text: string, options: {filterBadWords: boolean}) => Promise<object[]>,
   *   speak: (text: string) => Promise<Blob>, onChange: (state: object) => void,
   *   audio?: HTMLAudioElement}} options
   */
  constructor({ prepare, speak, onChange, audio }) {
    this.#prepare = prepare;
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
    this.#filterBadWords = filterBadWords;
    await this.#prepareAndLoad({ index: 0, shouldPlay: true });
  }

  play() {
    return this.#player.play();
  }

  pause() {
    this.#turn += 1;
    if (this.#isPreparing) {
      this.#isPreparing = false;
      this.#page = { key: '', selection: '', text: '' }; // nothing loaded yet, so play opens it again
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
    if (!this.#page.text) return;
    const { index } = this.#player.state;
    await this.#prepareAndLoad({ index, shouldPlay: this.isActive });
  }

  async #prepareAndLoad({ index, shouldPlay }) {
    const turn = ++this.#turn;
    this.#player.pause();
    this.#isPreparing = true;
    this.#error = null;
    this.#onChange();
    try {
      const chunks = await this.#prepare(this.#page.text, { filterBadWords: this.#filterBadWords });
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
