import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BackendError } from '../extension/backend-client.js';
import { withoutFragment } from '../extension/page-address.js';
import { PagePlayer } from '../extension/page-player.js';

class FakeAudio extends EventTarget {
  async play() {}
  pause() {}
}

const page = (name) => ({ key: name, selection: '', text: `${name} text` });
const options = { filterBadWords: true, speed: 1.25 };
const toChunks = (text) =>
  [0, 1, 2].map((id) => ({ id, original: `${text} ${id}`, normalized: `${text} ${id}`, changes: [] }));

const setUp = (prepare = async (text) => toChunks(text)) => {
  const states = [];
  const requests = [];
  const player = new PagePlayer({
    prepare: (text, given) => {
      requests.push({ text, ...given });
      return prepare(text, given);
    },
    speak: async () => new Blob(['x'.repeat(100)]),
    onChange: (state) => states.push(state.status),
    audio: new FakeAudio(),
  });
  return { player, states, requests };
};

test('prepares a page, then reads it at the chosen speed', async () => {
  const { player, states, requests } = setUp();
  await player.open(page('A'), options);
  assert.deepEqual(requests, [{ text: 'A text', filterBadWords: true }]);
  assert.ok(states.indexOf('preparing') < states.indexOf('playing'));
  assert.deepEqual([player.state.status, player.state.pageKey, player.state.speed], ['playing', 'A', 1.25]);
});

test('ignores an older page that arrives late', async () => {
  const replies = { 'A text': Promise.withResolvers(), 'B text': Promise.withResolvers() };
  const { player } = setUp((text) => replies[text].promise);
  const first = player.open(page('A'), options);
  const second = player.open(page('B'), options);
  replies['B text'].resolve(toChunks('B'));
  await second;
  replies['A text'].resolve(toChunks('A'));
  await first;
  assert.deepEqual([player.state.pageKey, player.state.chunk.original], ['B', 'B 0']);
});

test('pausing while the text is prepared keeps it silent', async () => {
  const reply = Promise.withResolvers();
  const { player } = setUp(() => reply.promise);
  const opened = player.open(page('A'), options);
  player.pause();
  reply.resolve(toChunks('A'));
  await opened;
  assert.deepEqual([player.state.status, player.state.pageKey, player.isActive], ['idle', '', false]);
});

test('changing the bad-words filter keeps the sentence', async () => {
  const { player, requests } = setUp();
  await player.setFilterBadWords(false); // no page yet
  assert.equal(requests.length, 0);
  await player.open(page('A'), options);
  await player.next();
  await player.setFilterBadWords(false);
  assert.equal(requests.at(-1).filterBadWords, false);
  assert.deepEqual([player.state.index, player.state.status], [1, 'playing']);
  player.pause();
  await player.setFilterBadWords(true);
  assert.deepEqual([player.state.index, player.state.status], [1, 'paused']);
});

test('replays the sentence when comparing with the raw text', async () => {
  const { player } = setUp();
  await player.open(page('A'), options);
  player.pause();
  await player.setRaw(true);
  assert.deepEqual([player.state.isRaw, player.state.status, player.state.index], [true, 'playing', 0]);
});

test('a pause right after comparing is not undone', async () => {
  const { player } = setUp();
  await player.open(page('A'), options);
  const compared = player.setRaw(true);
  player.pause();
  await compared;
  assert.equal(player.state.status, 'paused');
});

test('reports that the server is off, and recovers', async () => {
  let isOff = true;
  const { player } = setUp(async (text) => {
    if (isOff) throw new BackendError('server-off', 'no server');
    return toChunks(text);
  });
  await player.open(page('A'), options);
  assert.deepEqual([player.state.status, player.state.error, player.state.total], ['error', 'server-off', 0]);
  isOff = false;
  await player.open(page('A'), options);
  assert.equal(player.state.status, 'playing');
});

test('page addresses ignore plain fragments but keep app routes', () => {
  assert.equal(withoutFragment('https://a.md/x#part'), 'https://a.md/x');
  assert.equal(withoutFragment('https://a.md/#/x'), 'https://a.md/#/x');
});
