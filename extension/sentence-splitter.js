const MAX_SENTENCE_LENGTH = 200; // some browsers cut speech off after about 15 seconds
// A short word before a full stop may be an abbreviation, such as "art." or "mun.". Two sentences
// spoken together do no harm, but one cut after "art." is read wrongly.
const ABBREVIATION = /(?:^|[\s(])(?:\p{L}\p{Ll}{0,3}|e\.g|i\.e)\.$/u;
// Latin punctuation needs whitespace after it, so "4.80" is never cut, even across chunks.
const BOUNDARY = /[.!?…]+["'”’)\]]*(?=\s)|[。！？]+|\n+/gu;

const toSpeakable = (text) =>
  text
    .replace(/^\s*(?:[-*•]\s+|#+\s+)/u, '')
    .replace(/[*`]|__/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();

/** Turns streamed text into whole sentences, so speech can start before the reply is complete. */
export class SentenceSplitter {
  #buffer = '';

  /** @returns {string[]} sentences completed by this chunk */
  push(chunk) {
    this.#buffer += chunk;
    const sentences = [];
    for (let end = this.#nextBoundary(); end > 0; end = this.#nextBoundary()) {
      sentences.push(this.#take(end));
    }
    return sentences.filter(Boolean);
  }

  /** @returns {string[]} whatever is left once the stream has ended */
  flush() {
    return [this.#take(this.#buffer.length)].filter(Boolean);
  }

  #nextBoundary() {
    for (const match of this.#buffer.matchAll(BOUNDARY)) {
      const end = match.index + match[0].length;
      if (end > MAX_SENTENCE_LENGTH) break;
      if (!ABBREVIATION.test(this.#buffer.slice(0, end))) return end;
    }
    if (this.#buffer.length <= MAX_SENTENCE_LENGTH) return 0;
    const lastSpace = this.#buffer.lastIndexOf(' ', MAX_SENTENCE_LENGTH);
    return lastSpace > 0 ? lastSpace : MAX_SENTENCE_LENGTH;
  }

  #take(end) {
    const sentence = toSpeakable(this.#buffer.slice(0, end));
    this.#buffer = this.#buffer.slice(end);
    return sentence;
  }
}

/** @returns {string[]} the sentences of a complete text */
export const splitSentences = (text) => {
  const splitter = new SentenceSplitter();
  return [...splitter.push(text), ...splitter.flush()];
};
