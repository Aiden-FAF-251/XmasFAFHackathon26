import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { test } from 'node:test';
import { BackendError } from '../extension/backend-client.js';
import { ErrorCode, ReaderError } from '../extension/errors.js';
import { RomanianVoice } from '../extension/romanian-voice.js';

class FakeAudio extends EventTarget {
  async play() {}
  pause() {}
}

const toChunks = (text) =>
  text.split('|').map((part, id) => ({ id, original: part, normalized: `ro:${part}`, changes: [] }));

/** Text is cut into sentences at "|". Each one is heard until finish() is called. */
const setUp = ({ prepare = async (text) => toChunks(text), speak, browserError } = {}) => {
  const log = { asked: [], browser: [], calls: [] };
  const audio = new FakeAudio();
  const voice = new RomanianVoice({
    prepare,
    speak: async (text) => {
      log.asked.push(text);
      await speak?.(text);
      return new Blob(['x'.repeat(100)]);
    },
    browserVoice: {
      say: async (text, { language }) => {
        if (browserError) throw browserError;
        log.browser.push([language, text]);
      },
      pause: () => log.calls.push('pause'),
      resume: () => log.calls.push('resume'),
      clear: () => log.calls.push('clear'),
    },
    getSettings: () => ({ rate: 1.5, filterBadWords: true }),
    audio,
  });
  const finish = async () => {
    audio.dispatchEvent(new Event('ended'));
    await settle();
  };
  return { voice, log, audio, finish };
};

test('speaks Romanian text through the server, in order', async () => {
  const { voice, log, audio, finish } = setUp();
  const said = [];
  voice.say('A|B').then(() => said.push('AB'));
  voice.say('C').then(() => said.push('C'));
  await settle();
  assert.equal(audio.playbackRate, 1.5);
  await finish();
  assert.deepEqual(said, []);
  await finish();
  assert.deepEqual(said, ['AB']);
  await finish();
  assert.deepEqual(said, ['AB', 'C']);
  assert.deepEqual(log.asked, ['ro:A', 'ro:B', 'ro:C']);
  assert.deepEqual(log.browser, []);
});

test('reads short text without diacritics through the server', async () => {
  const { voice, log } = setUp();
  voice.say('Joi: inchis.');
  await settle();
  assert.deepEqual([log.asked, log.browser], [['ro:Joi: inchis.'], []]);
});

test('leaves only Russian text to the browser voice', async () => {
  const { voice, log } = setUp();
  await voice.say('Мэрия открыта. Адрес: bd. Ștefan.');
  assert.deepEqual(log.browser, [['ru', 'Мэрия открыта.'], ['ru', 'Адрес: bd. Ștefan.']]);
  assert.deepEqual(log.asked, []);
});

test('uses the browser voice while the server is off', async () => {
  const { voice, log } = setUp({ prepare: async () => { throw new BackendError('server-off', 'off'); } });
  await voice.say('Salut.');
  assert.deepEqual(log.browser, [['ro', 'Salut.']]);
});

test('finishes the text with the browser voice if the server stops halfway', async () => {
  const { voice, log, finish } = setUp({
    speak: (text) => { if (text !== 'ro:A') throw new BackendError('server-off', 'off'); },
  });
  const said = voice.say('A|B|C');
  await settle();
  await finish();
  await said;
  assert.deepEqual(log.browser, [['ro', 'B'], ['ro', 'C']]);
});

test('pauses and resumes, also before the text is ready', async () => {
  const reply = Promise.withResolvers();
  const { voice, log, finish } = setUp({ prepare: () => reply.promise });
  let isDone = false;
  voice.say('A').then(() => { isDone = true; });
  voice.pause();
  reply.resolve(toChunks('A'));
  await settle();
  assert.deepEqual(log.asked, []);
  voice.resume();
  await settle();
  assert.deepEqual(log.asked, ['ro:A']);
  voice.pause();
  voice.resume();
  await finish();
  assert.equal(isDone, true);
  voice.pause();
  voice.resume(); // nothing left, so nothing may be repeated
  await settle();
  assert.deepEqual(log.asked, ['ro:A']);
});

test('clear settles everything and the next text is spoken', async () => {
  const { voice, log, finish } = setUp();
  const dropped = [voice.say('A'), voice.say('B')];
  await settle();
  voice.clear();
  await Promise.all(dropped);
  const next = voice.say('C');
  await settle();
  await finish();
  await next;
  assert.deepEqual(log.asked, ['ro:A', 'ro:C']);
});

test('rejects everything when no voice works', async () => {
  const browserError = new ReaderError(ErrorCode.NO_VOICE);
  const { voice } = setUp({ browserError });
  const results = await Promise.allSettled([voice.say('Привет.'), voice.say('Salut.')]);
  assert.deepEqual(results.map(({ reason }) => reason), [browserError, browserError]);
});
