import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SentenceSplitter } from '../extension/sentence-splitter.js';

const split = (...chunks) => {
  const splitter = new SentenceSplitter();
  return [...chunks.flatMap((chunk) => splitter.push(chunk)), ...splitter.flush()];
};

test('joins a sentence split across chunks', () => {
  assert.deepEqual(split('Prices dou', 'bled. Children', ' go free.'), ['Prices doubled.', 'Children go free.']);
});

test('never cuts a price, even between chunks', () => {
  assert.deepEqual(split('It costs 4.', '80 pounds. Done.'), ['It costs 4.80 pounds.', 'Done.']);
});

test('keeps titles, initials and Romanian abbreviations together', () => {
  assert.deepEqual(split('Conform art. 12 alin. (2), mun. Chișinău plătește. Gata. '), ['Conform art. 12 alin. (2), mun. Chișinău plătește.', 'Gata.']);
  assert.deepEqual(split('Dr. J. Reed wrote it. '), ['Dr. J. Reed wrote it.']);
});

test('removes Markdown that would be read aloud', () => {
  assert.deepEqual(split('## **News**\n* First item\n'), ['News', 'First item']);
});

test('splits languages that use no space after a full stop', () => {
  assert.deepEqual(split('你好。再见。'), ['你好。', '再见。']);
});

test('breaks up very long text at a space and loses nothing', () => {
  const text = 'word '.repeat(200).trim();
  const sentences = split(text);
  assert.ok(sentences.length > 1 && sentences.every(({ length }) => length <= 200));
  assert.equal(sentences.join(' '), text);
});

test('breaks up a long sentence even when its full stop has arrived', () => {
  const sentences = split(`${'word '.repeat(100)}ending. Next.`);
  assert.ok(sentences.every(({ length }) => length <= 200));
  assert.equal(sentences.at(-1), 'Next.');
});
