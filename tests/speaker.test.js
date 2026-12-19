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
});

test('fails at once for the whole queue when there is no voice', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const speaker = speakerWith(new FakeEngine([]));
  const results = Promise.allSettled([speaker.say('one'), speaker.say('two')]);
  t.mock.timers.tick(2_000);
  assert.deepEqual((await results).map(({ reason }) => reason.code), [ErrorCode.NO_VOICE, ErrorCode.NO_VOICE]);
});

test('matches the voice to the language and prefers offline voices', () => {
  const voices = [onlineGerman, english, german];
  assert.equal(pickVoice(voices, { language: 'de' }), german);
  assert.equal(pickVoice(voices, { language: 'de', voiceName: 'Cloud' }), onlineGerman);
  assert.equal(pickVoice(voices, { language: 'de', voiceName: 'Sam' }), german);
  assert.equal(pickVoice(voices, { language: 'fi' }), english);
  assert.equal(pickVoice(voices, {}), english);
});

test('moves on when a voice never reports that it has finished', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const engine = new FakeEngine();
  const speaker = speakerWith(engine);
  speaker.say('stuck');
  speaker.say('next');
  await settle();
  t.mock.timers.tick(10_000);
  await settle();
  assert.deepEqual(engine.started, ['stuck', 'next']);
  assert.equal(engine.active.text, 'next');
});
