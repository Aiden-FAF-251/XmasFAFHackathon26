import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { test } from 'node:test';
import { ErrorCode } from '../extension/errors.js';
import { Speaker, pickVoice } from '../extension/speaker.js';

const english = { name: 'Sam', lang: 'en-US', localService: true, default: true };
const german = { name: 'Anna', lang: 'de-DE', localService: true, default: false };
const onlineGerman = { name: 'Cloud', lang: 'de-DE', localService: false, default: false };

class FakeEngine extends EventTarget {
  started = [];
  constructor(voices = [english]) {
    super();
    this.voices = voices;
  }
  getVoices() { return this.voices; }
  speak(utterance) {
    this.started.push(utterance.text);
    this.active = utterance;
    utterance.onstart();
  }
  cancel() {
    this.active?.onerror({ error: 'canceled' });
    this.active = null;
  }
  async finish() {
    const { active } = this;
    this.active = null;
    active.onend();
    await settle();
  }
}

const speakerWith = (engine) =>
  new Speaker({ engine, getSettings: () => ({ voiceName: '', rate: 1 }), createUtterance: (text) => ({ text }) });

test('speaks sentences in order, one at a time', async () => {
  const engine = new FakeEngine();
  const speaker = speakerWith(engine);
  speaker.say('one');
  const last = speaker.say('two');
  await settle();
  assert.deepEqual(engine.started, ['one']);
  await engine.finish();
  assert.deepEqual(engine.started, ['one', 'two']);
  await engine.finish();
  await last;
});

test('resuming repeats the sentence that was cut off', async () => {
  const engine = new FakeEngine();
  const speaker = speakerWith(engine);
  speaker.say('one');
  await settle();
  speaker.pause();
  await settle();
  assert.equal(engine.active, null);
  speaker.resume();
  await settle();
  assert.deepEqual(engine.started, ['one', 'one']);
  speaker.clear();
});

test('clearing releases everyone who was waiting', async () => {
  const engine = new FakeEngine();
  const speaker = speakerWith(engine);
  const waiting = [speaker.say('one'), speaker.say('two')];
  await settle();
  speaker.clear();
  await Promise.all(waiting);
  speaker.say('three');
  await settle();
  assert.deepEqual(engine.started, ['one', 'three']);
  speaker.clear();
});

test('fails at once for the whole queue when there is no voice', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const speaker = speakerWith(new FakeEngine([]));
  const results = Promise.allSettled([speaker.say('one'), speaker.say('two')]);
  t.mock.timers.tick(2_000);
  assert.deepEqual((await results).map(({ reason }) => reason.code), [ErrorCode.NO_VOICE, ErrorCode.NO_VOICE]);
});

test('matches the voice to the language', () => {
  const voices = [onlineGerman, english, german];
  assert.equal(pickVoice(voices, { language: 'de' }), german);
  assert.equal(pickVoice(voices, { language: 'de', voiceName: 'Sam' }), german);
  assert.equal(pickVoice(voices, { language: 'fi' }), english);
  assert.equal(pickVoice(voices, {}), english);
  assert.equal(pickVoice(voices, { language: 'ro', voiceName: 'Sam' }), undefined); // never Romanian in an English voice
});

test('moves on when a voice never reports that it has finished', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const engine = new FakeEngine();
  const speaker = speakerWith(engine);
  speaker.say('stuck');
  speaker.say('next');
  await settle();
  t.mock.timers.tick(12_000);
  await settle();
  assert.deepEqual(engine.started, ['stuck', 'next']);
  assert.equal(engine.active.text, 'next');
});

test('a silenced sentence cannot cut off a later one', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const engine = new FakeEngine();
  engine.cancel = () => { engine.active = null; }; // some engines do not report cancelling
  const speaker = speakerWith(engine);
  speaker.say('old');
  await settle();
  speaker.clear();
  t.mock.timers.tick(5_000);
  speaker.say('a much longer sentence that is still being spoken');
  await settle();
  t.mock.timers.tick(8_000);
  await settle();
  assert.equal(engine.active?.text, 'a much longer sentence that is still being spoken');
});

test('tries again when the engine drops a sentence by mistake', async () => {
  const engine = new FakeEngine();
  const speak = engine.speak.bind(engine);
  let isFirst = true;
  engine.speak = (utterance) => {
    if (!isFirst) return speak(utterance);
    isFirst = false;
    return utterance.onerror({ error: 'interrupted' });
  };
  const speech = speakerWith(engine).say('hello');
  await settle();
  await engine.finish();
  await speech;
  assert.deepEqual(engine.started, ['hello']);
});

test('never uses an online voice, which would send the page text away', () => {
  assert.equal(pickVoice([onlineGerman, english], { language: 'de' }), english);
  assert.equal(pickVoice([onlineGerman, english], { language: 'de', voiceName: 'Cloud' }), english);
  assert.equal(pickVoice([onlineGerman], { language: 'de' }), undefined);
});

test('tries once more when the engine silently drops a sentence, then gives up', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const engine = new FakeEngine();
  let attempts = 0;
  engine.speak = () => { attempts += 1; };
  const result = assert.rejects(speakerWith(engine).say('hello'), { code: ErrorCode.NO_VOICE });
  await settle();
  t.mock.timers.tick(2_000);
  await settle();
  assert.equal(attempts, 2);
  t.mock.timers.tick(5_000);
  await result;
});

test('a late event from the first try does not fail the second', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const engine = new FakeEngine();
  const tries = [];
  engine.speak = (utterance) => tries.push(utterance);
  const speech = speakerWith(engine).say('hello');
  await settle();
  t.mock.timers.tick(2_000);
  await settle();
  tries[0].onerror({ error: 'canceled' });
  tries[1].onstart();
  tries[1].onend();
  await speech;
});

test('a late error from the first try does not clear the second try timeout', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const engine = new FakeEngine();
  const tries = [];
  engine.speak = (utterance) => tries.push(utterance);
  const result = assert.rejects(speakerWith(engine).say('hello'), { code: ErrorCode.NO_VOICE });
  await settle();
  t.mock.timers.tick(2_000);
  await settle();
  tries[0].onerror({ error: 'canceled' });
  t.mock.timers.tick(5_000);
  await result;
});

test('clamps invalid speech rates safely', async () => {
  const engine = new FakeEngine();
  const speaker = new Speaker({
    engine,
    getSettings: () => ({ voiceName: '', rate: 0 }),
    createUtterance: (text) => ({ text }),
  });
  const speech = speaker.say('hello');
  await settle();
  assert.equal(engine.active.rate, 1);
  await engine.finish();
  await speech;
});
