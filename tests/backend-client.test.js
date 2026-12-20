import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { askQuestion, checkHealth, prepareText, speakText, transcribeAudio } from '../extension/backend-client.js';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Replaces fetch and remembers the last request. */
const fakeFetch = (reply) => {
  const last = {};
  globalThis.fetch = async (url, options) => {
    Object.assign(last, { url, options, body: options.body && JSON.parse(options.body) });
    return reply();
  };
  return last;
};

test('sends text to this computer only and returns the sentences', async () => {
  const last = fakeFetch(() => Response.json({ chunks: [{ id: 0 }] }));
  assert.deepEqual(await prepareText('Salut.', { filterBadWords: false }), [{ id: 0 }]);
  assert.equal(last.url, 'http://127.0.0.1:8000/api/prepare');
  assert.deepEqual(last.body, { text: 'Salut.', filter_bad_words: false });
  assert.equal(last.options.redirect, 'error');
});

test('returns audio and answers', async () => {
  fakeFetch(() => new Response('wav'));
  assert.equal((await speakText('Salut.')).size, 3);
  const last = fakeFetch(() => Response.json({ answer: 'Da.' }));
  assert.equal((await askQuestion('Pagina', 'Ce?')).answer, 'Da.');
  assert.deepEqual(last.body, { page_text: 'Pagina', question: 'Ce?' });
});

test('tells apart a server that is off, slow or failing', async () => {
  fakeFetch(() => { throw new TypeError('fetch failed'); });
  await assert.rejects(checkHealth(), { code: 'server-off' });
  fakeFetch(() => { throw new DOMException('too slow', 'TimeoutError'); });
  await assert.rejects(checkHealth(), { code: 'timeout' });
  fakeFetch(() => new Response('broken', { status: 503 }));
  await assert.rejects(checkHealth(), { code: 'failed', message: 'HTTP 503: broken' });
  fakeFetch(() => new Response('not json'));
  await assert.rejects(checkHealth(), { code: 'failed' });
});

test('sends a spoken question and returns its text', async () => {
  let sent;
  globalThis.fetch = async (url, options) => {
    sent = { url, body: options.body };
    return Response.json({ text: 'Ce prevede legea?' });
  };
  assert.equal(await transcribeAudio(new Blob(['sound'])), 'Ce prevede legea?');
  assert.equal(sent.url, 'http://127.0.0.1:8000/api/transcribe');
  assert.equal(sent.body.get('language'), 'ro');
  assert.equal(await sent.body.get('file').text(), 'sound');
});

test('treats a recording that is too short to contain sound as silence', async () => {
  globalThis.fetch = async () => new Response('no sound', { status: 400 });
  assert.equal(await transcribeAudio(new Blob(['x'])), '');
});

test('says when speech recognition is not installed', async () => {
  for (const status of [501, 503]) {
    globalThis.fetch = async () => new Response('missing', { status });
    await assert.rejects(transcribeAudio(new Blob(['sound'])), { code: 'no-recognition' });
  }
  globalThis.fetch = async () => new Response('broken', { status: 500 });
  await assert.rejects(transcribeAudio(new Blob(['sound'])), { code: 'failed' });
});
