import { PagePlayer } from './page-player.js';
import { splitSentences } from './sentence-splitter.js';
import { Speaker } from './speaker.js';

/**
 * Speaks answers and messages. Our own voice comes first. If it does not work, for example because
 * the local server is off, the computer's Romanian voice speaks instead, so that nothing is only text.
 */
export class AnswerPlayer {
  #player;
  #backupVoice;
  #onSilent;
  #text = '';
  #speed = 1;
  #backupStatus = 'idle'; // or 'speaking' or 'paused'
  #turn = 0; // grows with every text, so that the end of an older one is ignored

  /**
   * @param {{prepare: Function, speak: Function, onSilent: (error: unknown) => void,
   *   audio?: HTMLAudioElement, backupVoice?: Speaker}} options prepare, speak and audio are as in
   *   PagePlayer; onSilent is called when no voice works
   */
  constructor({ prepare, speak, onSilent, audio, backupVoice }) {
    this.#onSilent = onSilent;
    this.#backupVoice =
      backupVoice ?? new Speaker({ getSettings: () => ({ voiceName: '', rate: this.#speed }) });
    this.#player = new PagePlayer({
      prepare,
      speak,
      audio,
      onChange: ({ status }) => {
        if (status === 'error') this.#useBackup();
      },
    });
  }

  get isActive() {
    return this.#player.isActive || this.#backupStatus === 'speaking';
  }

  /** Replaces whatever is being spoken. @param {{filterBadWords: boolean, speed: number}} options */
  say(text, options) {
    this.#turn += 1;
    this.#backupStatus = 'idle';
    this.#backupVoice.clear();
    this.#text = text;
    this.#speed = options.speed;
    return this.#player.open({ key: 'answer', selection: '', blocks: [{ type: 'text', text }] }, options);
  }

  pause() {
    this.#player.pause();
    if (this.#backupStatus !== 'speaking') return;
    this.#backupStatus = 'paused';
    this.#backupVoice.pause();
  }

  play() {
    if (this.#backupStatus !== 'paused') return this.#player.play();
    this.#backupStatus = 'speaking';
    return this.#backupVoice.resume();
  }

  setSpeed(speed) {
    this.#speed = speed;
    this.#player.setSpeed(speed);
  }

  async #useBackup() {
    if (this.#backupStatus !== 'idle') return;
    const turn = this.#turn;
    this.#backupStatus = 'speaking';
    try {
      const sentences = splitSentences(this.#text);
      await Promise.all(sentences.map((sentence) => this.#backupVoice.say(sentence, { language: 'ro' })));
    } catch (error) {
      if (turn === this.#turn) this.#onSilent(error);
    }
    if (turn === this.#turn) this.#backupStatus = 'idle';
  }
}
