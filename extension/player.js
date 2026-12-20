import { BackendError } from './backend-client.js';

const EXPAND_AHEAD = 5; // sentences; a description takes the model several seconds
const EMPTY_WAV_BYTES = 44; // only the file header: the sentence had nothing to pronounce, such as "---"

/**
 * Reads sentences aloud one by one.
 * Status: idle (no text) → loading → playing ⇄ paused → ended, or error.
 */
export class Player {
  #speak;
  #onChange;
  #audio;
  #chunks = [];
  #index = 0;
  #status = 'idle';
  #error = null;
  #isRaw = false;
  #speed = 1;
  #audioUrl = '';
  #isLoaded = false; // the audio element holds the current sentence
  #downloads = new Map(); // text → its audio, for the current and the next sentence
  #turn = 0; // grows with every command, so a late reply to an older one is ignored

  /**
   * @param {{speak: (text: string) => Promise<Blob>, onChange?: (state: object) => void,
   *   audio?: HTMLAudioElement}} options speak returns the audio of one sentence
   */
  constructor({ speak, onChange = () => {}, audio = new Audio() }) {
    this.#speak = speak;
    this.#onChange = onChange;
    this.#audio = audio;
    this.#audio.addEventListener('ended', () => {
      if (this.#status === 'playing') this.#continueAfterSentence();
    });
  }

  get state() {
    return {
      status: this.#status,
      error: this.#error,
      index: this.#index,
      total: this.#chunks.length,
      chunk: this.#chunks[this.#index] ?? null,
      isRaw: this.#isRaw,
      speed: this.#speed,
    };
  }

  /**
   * Replaces the text. Does not start reading.
   * @param {object[]} chunks from /api/prepare. One with an expand function stands for sentences that
   *   are not known yet, and is replaced by what expand returns (at least one sentence).
   * @param {number} [index] the sentence to start from
   */
  load(chunks, index = 0) {
    this.stop();
    this.#chunks = [...chunks];
    this.#index = Math.max(Math.min(index, chunks.length - 1), 0);
    if (chunks.length > 0) this.#setStatus('paused');
  }

  /** Starts reading, or carries on from where it was paused. */
  async play() {
    if (this.#chunks.length === 0 || ['loading', 'playing'].includes(this.#status)) return;
    if (this.#status === 'ended') this.#index = 0;
    if (!this.#isLoaded) {
      await this.#startSentence();
      return;
    }
    const turn = ++this.#turn;
    await this.#startAudio(turn);
  }

  pause() {
    if (!['loading', 'playing'].includes(this.#status)) return;
    this.#turn += 1;
    this.#audio.pause();
    this.#setStatus('paused');
  }

  next() {
    return this.#goTo(this.#index + 1);
  }

  previous() {
    return this.#goTo(this.#index - 1);
  }

  /** Pauses for good and forgets the text. */
  stop() {
    this.#turn += 1;
    this.#audio.pause();
    this.#releaseAudio();
    this.#downloads.clear();
    this.#chunks = [];
    this.#index = 0;
    this.#setStatus('idle');
  }

  /** Changes the sentence being heard at once, without asking the server again. */
  setSpeed(speed) {
    this.#speed = speed;
    this.#applySpeed();
    this.#onChange(this.state);
  }

  /** Chooses between the text as written and the corrected text, to compare them. */
  async setRaw(isRaw) {
    if (isRaw === this.#isRaw) return;
    this.#isRaw = isRaw;
    this.#isLoaded = false; // the loaded audio is the other version
    if (['loading', 'playing'].includes(this.#status)) await this.#startSentence();
    else this.#onChange(this.state);
  }

  /** Skipping always speaks, so a listener who cannot see the screen knows where they are. */
  async #goTo(index) {
    if (this.#chunks.length === 0) return;
    this.#index = Math.min(Math.max(index, 0), this.#chunks.length - 1);
    await this.#startSentence();
  }

  #continueAfterSentence() {
    if (this.#index < this.#chunks.length - 1) {
      this.#goTo(this.#index + 1);
      return;
    }
    this.#isLoaded = false;
    this.#setStatus('ended');
  }

  async #startSentence() {
    const turn = ++this.#turn;
    this.#audio.pause();
    this.#isLoaded = false;
    this.#setStatus('loading');
    let blob;
    try {
      const chunk = this.#chunks[this.#index];
      if (chunk.expand) await this.#expand(chunk);
      if (turn !== this.#turn) return;
      blob = await this.#download(this.#index);
    } catch (error) {
      if (turn === this.#turn) this.#fail(error);
      return;
    }
    if (turn !== this.#turn) return;
    this.#prepareNext();
    if (blob.size <= EMPTY_WAV_BYTES) {
      this.#continueAfterSentence();
      return;
    }
    this.#loadAudio(blob);
    await this.#startAudio(turn);
  }

  async #startAudio(turn) {
    this.#setStatus('playing');
    try {
      await this.#audio.play();
    } catch (error) {
      // Pausing or skipping also rejects play(), and that is not a failure.
      if (turn === this.#turn) this.#fail(error);
    }
  }

  /** Puts the real sentences in place of one that stood for them, and stays at the same sentence. */
  async #expand(chunk) {
    const sentences = await chunk.expand();
    const index = this.#chunks.indexOf(chunk);
    if (index < 0) return; // done already, or other text was loaded
    this.#chunks.splice(index, 1, ...sentences);
    if (index < this.#index) this.#index += sentences.length - 1;
    this.#onChange(this.state);
  }

  #textAt(index) {
    const chunk = this.#chunks[index];
    return this.#isRaw ? chunk.original : chunk.normalized;
  }

  #download(index) {
    const text = this.#textAt(index);
    if (!this.#downloads.has(text)) {
      const download = this.#speak(text);
      this.#downloads.set(text, download);
      // Forget a failed download, so that pressing play tries again.
      download.catch(() => {
        if (this.#downloads.get(text) === download) this.#downloads.delete(text);
      });
    }
    return this.#downloads.get(text);
  }

  /** Asks for the next sentence early, so there is no gap, and drops the audio already heard. */
  #prepareNext() {
    const wanted = [this.#textAt(this.#index)];
    const ahead = this.#chunks.slice(this.#index + 1, this.#index + 1 + EXPAND_AHEAD);
    const unknown = ahead.find(({ expand }) => expand);
    if (unknown) this.#expand(unknown).catch(() => {}); // tried again when its turn comes
    if (ahead.length > 0 && !ahead[0].expand) {
      wanted.push(this.#textAt(this.#index + 1));
      this.#download(this.#index + 1);
    }
    for (const text of this.#downloads.keys()) {
      if (!wanted.includes(text)) this.#downloads.delete(text);
    }
  }

  #loadAudio(blob) {
    this.#releaseAudio();
    this.#audioUrl = URL.createObjectURL(blob);
    this.#audio.src = this.#audioUrl;
    this.#applySpeed();
    this.#isLoaded = true;
  }

  #applySpeed() {
    // A new sentence resets playbackRate to defaultPlaybackRate, so set both.
    this.#audio.defaultPlaybackRate = this.#speed;
    this.#audio.playbackRate = this.#speed;
  }

  #releaseAudio() {
    if (this.#audioUrl) URL.revokeObjectURL(this.#audioUrl);
    this.#audioUrl = '';
    this.#isLoaded = false;
  }

  #fail(error) {
    console.warn('Sentence not played:', error);
    this.#isLoaded = false;
    this.#setStatus('error', error instanceof BackendError ? error.code : 'failed');
  }

  #setStatus(status, error = null) {
    this.#status = status;
    this.#error = error;
    this.#onChange(this.state);
  }
}
