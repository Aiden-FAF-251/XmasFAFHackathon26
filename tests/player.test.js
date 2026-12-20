import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { test } from 'node:test';
import { BackendError } from '../extension/backend-client.js';
import { Player } from '../extension/player.js';

/** Stands in for the browser's audio element, which Node does not have. */
class FakeAudio extends EventTarget {
  log = [];
  src = '';
  play() {
    this.log.push('play');
    return Promise.resolve();
  }
  pause() {
    this.log.push('pause');
  }
  finish() {
    this.dispatchEvent(new Event('ended'));
    return settle();
  }
}

const sentence = (id) => ({ id, original: `raw ${id}`, normalized: `ai ${id}`, changes: [] });
const sound = () => new Blob(['x'.repeat(100)]);

const setUp = ({ count = 3, speak = async () => sound() } = {}) => {
  const audio = new FakeAudio();
  const asked = [];
  const player = new Player({
    audio,
    speak: (text) => {
      asked.push(text);
      return speak(text);
    },
  });
  player.load(Array.from({ length: count }, (_, id) => sentence(id)));
  return { player, audio, asked };
};

test('reads every sentence, then ends and can start over', async () => {
  const { player, audio, asked } = setUp();
  assert.equal(player.state.status, 'paused');
  await player.play();
  await audio.finish();
  await audio.finish();
  assert.equal(player.state.index, 2);
  await audio.finish();
  assert.equal(player.state.status, 'ended');
  assert.deepEqual(asked, ['ai 0', 'ai 1', 'ai 2']); // each one only once, the next one early
  await player.play();
  assert.deepEqual([player.state.status, player.state.index], ['playing', 0]);
});

test('carries on in the middle of the sentence after a pause', async () => {
  const { player, audio, asked } = setUp();
  await player.play();
  const { src } = audio;
  player.pause();
  assert.equal(player.state.status, 'paused');
  await player.play();
  assert.equal(audio.src, src); // same audio, so the position is kept
  assert.deepEqual(asked, ['ai 0', 'ai 1']);
});

test('stays silent when paused before the audio arrives', async () => {
  const reply = Promise.withResolvers();
  const { player, audio } = setUp({ speak: () => reply.promise });
  const started = player.play();
  player.pause();
  reply.resolve(sound());
  await started;
  assert.equal(player.state.status, 'paused');
  assert.ok(!audio.log.includes('play'));
  await player.play();
  assert.equal(player.state.status, 'playing');
});

test('skips within the text and ignores late audio', async () => {
  const replies = [];
  const { player, audio } = setUp({
    speak: () => {
      const reply = Promise.withResolvers();
      replies.push(reply);
      return reply.promise;
    },
  });
  const first = player.play();
  const second = player.next();
  replies[1].resolve(sound());
  await second;
  const { src } = audio;
  replies[0].resolve(sound());
  await first;
  assert.deepEqual([player.state.index, audio.src], [1, src]);
});

test('skipping stops at both ends', async () => {
  const { player } = setUp({ count: 2 });
  await player.previous();
  assert.equal(player.state.index, 0);
  await player.next();
  await player.next();
  assert.deepEqual([player.state.index, player.state.status], [1, 'playing']);
});

test('compares the raw and corrected versions of the same sentence', async () => {
  const { player, asked } = setUp();
  await player.play();
  await player.next();
  asked.length = 0;
  await player.setRaw(true);
  assert.equal(asked[0], 'raw 1');
  assert.equal(player.state.index, 1);
  player.pause();
  await player.setRaw(false);
  assert.equal(player.state.status, 'paused');
  asked.length = 0;
  await player.play();
  assert.equal(asked[0], 'ai 1');
});

test('keeps the chosen speed for later sentences', async () => {
  const { player, audio } = setUp();
  await player.play();
  player.setSpeed(1.5);
  await audio.finish();
  assert.deepEqual([audio.playbackRate, audio.defaultPlaybackRate], [1.5, 1.5]);
});

test('passes over a sentence with nothing to pronounce', async () => {
  const speak = async (text) => (text === 'ai 0' ? new Blob(['x'.repeat(44)]) : sound());
  const { player } = setUp({ speak });
  await player.play();
  await settle();
  assert.deepEqual([player.state.index, player.state.status], [1, 'playing']);
});

test('reports that the server is off and tries again on play', async () => {
  let isOff = true;
  const speak = async () => {
    if (isOff) throw new BackendError('server-off', 'no server');
    return sound();
  };
  const { player } = setUp({ speak });
  await player.play();
  assert.deepEqual([player.state.status, player.state.error], ['error', 'server-off']);
  isOff = false;
  await player.play();
  assert.deepEqual([player.state.status, player.state.error], ['playing', null]);
});

test('a failed early download does not stop the current sentence', async () => {
  let failures = 1;
  const speak = async (text) => {
    if (text === 'ai 1' && failures-- > 0) throw new BackendError('failed', 'once');
    return sound();
  };
  const { player, audio } = setUp({ speak });
  await player.play();
  await settle();
  assert.equal(player.state.status, 'playing');
  await audio.finish();
  assert.deepEqual([player.state.index, player.state.status], [1, 'playing']);
});

test('does nothing without text, and stop forgets the text', async () => {
  const { player, audio } = setUp({ count: 0 });
  await player.play();
  await player.next();
  assert.deepEqual([player.state.status, audio.log.includes('play')], ['idle', false]);
  player.load([sentence(0)]);
  player.stop();
  assert.deepEqual([player.state.status, player.state.total], ['idle', 0]);
});

test('fills in unknown sentences early and stays at the same sentence', async () => {
  const { player, asked } = setUp();
  let expandCount = 0;
  const unknown = {
    ...sentence(1),
    expand: async () => {
      expandCount += 1;
      return [sentence(11), sentence(12)];
    },
  };
  player.load([sentence(0), unknown, sentence(2)]);
  await player.play();
  await settle();
  assert.deepEqual([player.state.index, player.state.total, expandCount], [0, 4, 1]);
  await player.next();
  assert.equal(player.state.chunk.normalized, 'ai 11');
  assert.ok(!asked.includes('ai 1'));
});

test('a pause while a sentence is being filled in keeps it silent', async () => {
  const { player, audio } = setUp();
  const reply = Promise.withResolvers();
  player.load([{ ...sentence(0), expand: () => reply.promise }]);
  const started = player.play();
  player.pause();
  reply.resolve([sentence(5)]);
  await started;
  assert.deepEqual([player.state.status, audio.log.includes('play')], ['paused', false]);
});
