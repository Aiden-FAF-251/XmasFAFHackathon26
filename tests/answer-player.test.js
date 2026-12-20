import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AnswerPlayer } from '../extension/answer-player.js';
import { BackendError } from '../extension/backend-client.js';

class FakeAudio extends EventTarget {
  async play() {}
  pause() {}
}

const options = { filterBadWords: true, speed: 1 };
const toChunks = async (text) => [{ original: text, normalized: text, changes: [] }];
const serverOff = async () => {
  throw new BackendError('server-off', 'off');
};

/** A backup voice that remembers what it was asked; each sentence ends when the test says so. */
const setUp = ({ prepare = toChunks, sayBackup } = {}) => {
  const calls = [];
  const failures = [];
  const spoken = Promise.withResolvers();
  const backupVoice = {
    say: (text, { language }) => {
      calls.push(`${language}: ${text}`);
      return sayBackup ? sayBackup() : spoken.promise;
    },
    pause: () => calls.push('pause'),
    resume: () => calls.push('resume'),
    clear: () => {},
  };
  const player = new AnswerPlayer({
    prepare,
    speak: async () => new Blob(['x'.repeat(100)]),
    onSilent: (error) => failures.push(error.message),
    audio: new FakeAudio(),
    backupVoice,
  });
  return { player, calls, failures, spoken };
};

const settle = () => new Promise((resolve) => { setTimeout(resolve); });

test('uses only our own voice while the server works', async () => {
  const { player, calls } = setUp();
  await player.say('Da.', options);
  assert.equal(player.isActive, true);
  player.pause();
  assert.equal(player.isActive, false);
  assert.deepEqual(calls, []);
});

test('the computer speaks Romanian when the server is off, and can be paused', async () => {
  const { player, calls, failures, spoken } = setUp({ prepare: serverOff });
  await player.say('Serverul este oprit. Pornește serverul.', options);
  assert.deepEqual(calls, ['ro: Serverul este oprit.', 'ro: Pornește serverul.']);
  assert.equal(player.isActive, true);
  player.pause();
  assert.equal(player.isActive, false);
  player.play();
  assert.deepEqual(calls.slice(2), ['pause', 'resume']);
  spoken.resolve();
  await settle();
  assert.deepEqual([player.isActive, failures], [false, []]);
});

test('reports when no voice works', async () => {
  const sayBackup = async () => {
    throw new Error('no voice');
  };
  const { player, failures } = setUp({ prepare: serverOff, sayBackup });
  await player.say('Eroare.', options);
  await settle();
  assert.deepEqual([player.isActive, failures], [false, ['no voice']]);
});
