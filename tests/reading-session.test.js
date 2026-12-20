import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { test } from 'node:test';
import { ErrorCode, ReaderError } from '../extension/errors.js';
import { errorMessage, messages } from '../extension/messages.js';
import { ReadingSession } from '../extension/reading-session.js';

const TAB = 1;

/** A session on a page with the given number of parts, each a single image by default. Speech is instant unless `holdSpeech` is set. */
const setUp = ({ parts = 3, blocks, describe, holdSpeech = false, voiceError, ...options } = {}) => {
  const log = { spoken: [], shown: [], notices: [], requests: [], calls: [] };
  const page = { position: 0, id: 'page-1' };
  const held = [];
  const imageOnly = () => [{ type: 'image', imageUrl: `image-${page.position}` }];
  const capture = (tabId) => ({ pageId: page.id, tabId, language: 'en', blocks: (blocks ?? imageOnly)() });
  const pages = {
    captureCurrent: async (tabId) => capture(tabId),
    captureNext: async ({ pageId, tabId }) => {
      if (pageId !== page.id) throw new ReaderError(ErrorCode.PAGE_CHANGED);
      if (page.position === parts - 1) throw new ReaderError(ErrorCode.END_OF_PAGE);
      page.position += 1;
      await settle();
      return capture(tabId);
    },
  };
  const voice = {
    say: (text) => {
      if (voiceError) return Promise.reject(voiceError);
      log.spoken.push(text);
      return holdSpeech ? new Promise((resolve) => held.push(resolve)) : Promise.resolve();
    },
    pause: () => log.calls.push('pause'),
    resume: () => log.calls.push('resume'),
    clear: () => held.splice(0).forEach((release) => release()),
  };
  const describer = {
    describe: (part, signal) => {
      log.requests.push(part.imageUrl);
      return describe ? describe(part, signal) : (async function* () { yield `About ${part.imageUrl}.`; })();
    },
  };
  const session = new ReadingSession({ pages, voice, describer, showText: async (text) => log.shown.push(text), showNotice: (m) => log.notices.push(m), ...options });
  return { session, log, page };
};

const heard = (number) => [messages.part(number), `About image-${number - 1}.`];

test('reads the current part first, then one more part per command', async () => {
  const { session, log } = setUp({ parts: 2 });
  await session.readNext(TAB);
  await session.readNext(TAB);
  await session.readNext(TAB);
  assert.deepEqual(log.spoken, [...heard(1), ...heard(2), messages.endOfPage]);
  assert.equal(log.requests[1], 'image-1');
  assert.deepEqual(log.shown, ['', 'About image-0.', '', 'About image-1.']);
});

test('starts again at part 1 on a new page or another tab', async () => {
  const { session, log, page } = setUp();
  await session.readNext(TAB);
  page.id = 'page-2';
  await session.readNext(TAB);
  await session.readNext(2);
  assert.equal(log.spoken.filter((text) => text === messages.part(1)).length, 3);
});

test('reads to the end', async () => {
  const { session, log } = setUp();
  await session.toggleReadToEnd(TAB);
  assert.deepEqual(log.spoken, [...heard(1), ...heard(2), ...heard(3), messages.endOfPage]);
});

test('stops at the part limit and can carry on from there', async () => {
  const { session, log } = setUp({ parts: 4, maxPartsPerRun: 2 });
  await session.toggleReadToEnd(TAB);
  assert.equal(log.spoken.at(-1), messages.partLimit(2));
  await session.toggleReadToEnd(TAB);
  assert.deepEqual(log.spoken.slice(5), [...heard(3), ...heard(4), messages.partLimit(2)]);
});

test('waits for speech before moving on, and pauses and resumes', async () => {
  const { session, log, page } = setUp({ holdSpeech: true });
  session.toggleReadToEnd(TAB);
  await settle();
  assert.equal(page.position, 0);
  session.toggleReadToEnd(TAB);
  session.toggleReadToEnd(TAB);
  assert.deepEqual(log.calls, ['pause', 'resume']);
});

test('stops a run when the page changes', async () => {
  const { session, log, page } = setUp({
    describe: async function* () { page.id = 'page-2'; yield 'Text.'; },
  });
  await session.toggleReadToEnd(TAB);
  assert.deepEqual(log.spoken, [messages.part(1), 'Text.', errorMessage(ErrorCode.PAGE_CHANGED)]);
});

test('next interrupts a reply in progress, and repeat then asks for it in full', async () => {
  let isFirst = true;
  const { session, log } = setUp({
    describe: async function* (part, signal) {
      yield 'Start. ';
      if (isFirst) {
        isFirst = false;
        await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
      }
      yield 'End.';
    },
  });
  session.readNext(TAB);
  await settle();
  await session.stop();
  await session.repeat();
  assert.deepEqual(log.spoken, [messages.part(1), 'Start.', messages.stopped, messages.part(1), 'Start.', 'End.']);
});

test('repeats a finished part without asking the model again', async () => {
  const { session, log } = setUp();
  await session.repeat();
  await session.readNext(TAB);
  await session.repeat();
  assert.deepEqual(log.spoken, [messages.nothingToRepeat, ...heard(1), ...heard(1)]);
  assert.equal(log.requests.length, 1);
});

test('only the last of several quick commands is carried out', async () => {
  const { session, log } = setUp();
  session.readNext(TAB);
  session.readNext(TAB);
  await session.stop();
  assert.deepEqual(log.spoken, [messages.stopped]);
});

const MIXED = () => [
  { type: 'text', text: 'Before 4.80.' },
  { type: 'image', imageUrl: 'chart' },
  { type: 'text', text: 'After.' },
];

test('reads text exactly and describes images where they appear', async () => {
  const { session, log } = setUp({ blocks: MIXED });
  await session.readNext(TAB);
  assert.deepEqual(log.spoken, [messages.part(1), 'Before 4.80.', 'About chart.', 'After.']);
  assert.deepEqual(log.requests, ['chart']);
  assert.equal(log.shown.at(-1), 'Before 4.80.\n\nAbout chart.\n\nAfter.');
});

test('still reads all text when the model is down, and repeat asks again', async () => {
  let isServerUp = false;
  const { session, log } = setUp({
    blocks: MIXED,
    describe: async function* () {
      if (!isServerUp) throw new ReaderError(ErrorCode.SERVER_UNREACHABLE);
      yield 'A chart.';
    },
  });
  await session.readNext(TAB);
  const failure = [messages.imageFailed, errorMessage(ErrorCode.SERVER_UNREACHABLE)];
  assert.deepEqual(log.spoken, [messages.part(1), 'Before 4.80.', ...failure, 'After.']);
  isServerUp = true;
  await session.repeat();
  assert.deepEqual(log.spoken.slice(5), [messages.part(1), 'Before 4.80.', 'A chart.', 'After.']);
});

test('asks the model only once per part while it is down', async () => {
  const image = { type: 'image', imageUrl: 'photo' };
  const { session, log } = setUp({
    blocks: () => [image, image, image],
    describe: async function* () { throw new ReaderError(ErrorCode.MODEL_TIMEOUT); },
  });
  await session.readNext(TAB);
  assert.equal(log.requests.length, 1);
  assert.equal(log.spoken.filter((text) => text === messages.imageFailed).length, 3);
});

test('moves on from a part with nothing new', async () => {
  const { session, log } = setUp({ blocks: () => [] });
  await session.readNext(TAB);
  await session.readNext(TAB);
  assert.deepEqual(log.spoken, [messages.part(1), messages.nothingNew, messages.part(2), messages.nothingNew]);
});

test('shows a notice when speech does not work', async () => {
  const { session, log } = setUp({ voiceError: new ReaderError(ErrorCode.NO_VOICE) });
  await session.readNext(TAB);
  assert.deepEqual(log.notices, [errorMessage(ErrorCode.NO_VOICE)]);
});

test('does not skip a part whose capture was interrupted', async () => {
  const { session, log, page } = setUp();
  await session.readNext(TAB);
  session.readNext(TAB);
  while (page.position === 0) await Promise.resolve();
  await session.stop();
  await session.readNext(TAB);
  assert.deepEqual(log.spoken, [...heard(1), messages.stopped, ...heard(2)]);
  assert.equal(log.requests.at(-1), 'image-1');
});

test('says nothing more from a reply that ends just after stop', async () => {
  let finishReply;
  const { session, log } = setUp({
    describe: async function* () {
      yield 'Unfinished';
      await new Promise((resolve) => { finishReply = resolve; });
    },
  });
  session.readNext(TAB);
  await settle();
  const stopped = session.stop();
  finishReply();
  await stopped;
  assert.deepEqual(log.spoken, [messages.part(1), messages.stopped]);
});

test('reads the text when the browser could not take a picture', async () => {
  const { session, log } = setUp({
    blocks: () => [{ type: 'image', imageUrl: '' }, { type: 'text', text: 'After.' }],
  });
  await session.readNext(TAB);
  assert.deepEqual(log.spoken, [messages.part(1), messages.imageFailed, 'After.']);
  assert.deepEqual(log.requests, []);
});

test('pauses read-to-end even if pressed again before the first capture finishes', async () => {
  const { session, log } = setUp({ holdSpeech: true });
  session.toggleReadToEnd(TAB);
  session.toggleReadToEnd(TAB);
  session.toggleReadToEnd(TAB);
  assert.deepEqual(log.calls, ['pause', 'resume']);
});

test('repeat after interrupted capture repeats the last heard part instead of the aborted capture', async () => {
  const { session, log, page } = setUp();
  await session.readNext(TAB);
  session.readNext(TAB);
  while (page.position === 0) await Promise.resolve();
  await session.stop();
  await session.repeat();
  assert.deepEqual(log.spoken, [...heard(1), messages.stopped, ...heard(1)]);
  assert.equal(log.requests.length, 1);
});

test('interrupt stops reading without saying anything', async () => {
  const { session, log } = setUp({ holdSpeech: true });
  session.toggleReadToEnd(TAB);
  await settle();
  const spoken = log.spoken.length;
  await session.interrupt();
  assert.equal(log.spoken.length, spoken);
});

test('gives the voice whole lines, so that it can tell abbreviations from sentence ends', async () => {
  const text = 'Conform art. 1, mun. Chișinău plătește. Gata.\n_____\nAl doilea rând';
  const { session, log } = setUp({ blocks: () => [{ type: 'text', text }] });
  await session.readNext(TAB);
  assert.deepEqual(log.spoken.slice(1), ['Conform art. 1, mun. Chișinău plătește. Gata.', 'Al doilea rând']);
});
