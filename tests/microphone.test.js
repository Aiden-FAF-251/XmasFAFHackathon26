import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { openMicrophone, startRecording } from '../extension/microphone.js';

class FakeRecorder extends EventTarget {
  state = 'inactive';
  mimeType = 'audio/webm';

  start() {
    this.state = 'recording';
  }

  stop() {
    this.state = 'inactive';
    this.dispatchEvent(Object.assign(new Event('dataavailable'), { data: new Blob(['sound']) }));
    this.dispatchEvent(new Event('stop'));
  }
}

const fakeStream = () => {
  const track = { isOn: true, stop: () => { track.isOn = false; } };
  return { track, getTracks: () => [track] };
};

/** Makes the browser refuse the microphone with this error. */
const refuseMicrophone = (errorName) => {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => { throw new DOMException('refused', errorName); } } },
  });
};

const realNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
beforeEach(() => {
  globalThis.MediaRecorder = FakeRecorder;
});
afterEach(() => {
  delete globalThis.MediaRecorder;
  Object.defineProperty(globalThis, 'navigator', realNavigator);
});

test('returns the recording and turns the microphone off', async () => {
  const stream = fakeStream();
  const recording = startRecording(stream);
  assert.equal(stream.track.isOn, true);
  recording.stop();
  recording.stop(); // a double press does no harm
  const audio = await recording.finished;
  assert.equal(await audio.text(), 'sound');
  assert.equal(audio.type, 'audio/webm');
  assert.equal(stream.track.isOn, false);
});

test('stops by itself if the listener forgets', async () => {
  const stream = fakeStream();
  await startRecording(stream, 1).finished;
  assert.equal(stream.track.isOn, false);
});

test('tells apart a forbidden and a missing microphone', async () => {
  refuseMicrophone('NotAllowedError');
  await assert.rejects(openMicrophone(), { code: 'microphone-denied' });
  refuseMicrophone('NotFoundError');
  await assert.rejects(openMicrophone(), { code: 'no-microphone' });
});
