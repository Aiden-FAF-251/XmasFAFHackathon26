import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { ErrorCode } from '../extension/errors.js';
import { COPY_PROMPT, KIND_PROMPT } from '../extension/prompt.js';
import { VisionClient } from '../extension/vision-client.js';

const event = (content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
const stream = (...chunks) => new Response(ReadableStream.from(chunks.map((c) => new TextEncoder().encode(c))));
const json = (value, status = 200) => new Response(JSON.stringify(value), { status });

const clientWith = (handler, settings = {}) =>
  new VisionClient({
    getSettings: () => ({ serverUrl: 'http://localhost:1234', model: 'seer', ...settings }),
    fetch: async (url, options) => handler(new URL(url).pathname, options.body && JSON.parse(options.body), options),
  });

const describe = async (client, signal = new AbortController().signal) => {
  let text = '';
  for await (const piece of client.describe({ imageUrl: 'data:,' }, signal)) text += piece;
  return text;
};

test('joins the streamed reply, even when events are cut mid-line', async () => {
  const whole = event('Hello ') + event('there.') + 'data: [DONE]\n\n';
  const client = clientWith(() => stream(whole.slice(0, 20), whole.slice(20)));
  assert.equal(await describe(client), 'Hello there.');
});

test('copies a picture that is only text, and describes any other', async () => {
  for (const [kind, isCopied] of [['Text.', true], ['chart', false], ['context', false]]) {
    const prompts = [];
    const client = clientWith((_, body) => {
      const prompt = body.messages[0].content[0].text;
      prompts.push(prompt);
      return stream(event(prompt === KIND_PROMPT ? kind : 'reply'));
    });
    assert.equal(await describe(client), 'reply'); // the kind itself is never spoken
    assert.deepEqual([prompts.length, prompts[1] === COPY_PROMPT], [2, isCopied]);
  }
});

test('picks a loaded vision model when none is chosen', async () => {
  let used;
  const client = clientWith((path, body) => {
    if (path === '/api/v0/models') {
      return json({ data: [{ id: 'text', type: 'llm' }, { id: 'idle', type: 'vlm' }, { id: 'ready', type: 'vlm', state: 'loaded' }] });
    }
    used = body.model;
    return stream(event('ok'));
  }, { model: '' });
  await describe(client);
  assert.equal(used, 'ready');
});

test('falls back to the standard model list for other servers', async () => {
  const client = clientWith((path) =>
    path === '/v1/models' ? json({ data: [{ id: 'nomic-embed' }, { id: 'llava' }] }) : json({}, 404));
  assert.deepEqual(await client.listModels(), ['llava']);
});

test('retries without the reasoning option when the server rejects it', async () => {
  const bodies = [];
  const client = clientWith((_, body) => {
    bodies.push(body);
    return 'reasoning_effort' in body ? json({}, 400) : stream(event('ok'));
  });
  assert.equal(await describe(client), 'ok');
  assert.equal(bodies.length, 4); // two questions, each asked twice
});

const failures = {
  [ErrorCode.SERVER_UNREACHABLE]: () => { throw new TypeError('fetch failed'); },
  [ErrorCode.SERVER_REFUSED]: () => json({}, 403),
  [ErrorCode.MODEL_FAILED]: () => stream('data: {"error":{"message":"out of memory"}}\n\n'),
};
for (const [code, handler] of Object.entries(failures)) {
  test(`reports ${code}`, () => assert.rejects(describe(clientWith(handler)), { code }));
}

test('reports NO_VISION_MODEL', () =>
  assert.rejects(describe(clientWith(() => json({ data: [{ id: 'text', type: 'llm' }] }), { model: '' })), {
    code: ErrorCode.NO_VISION_MODEL,
  }));

test('reports an empty reply as MODEL_FAILED', () =>
  assert.rejects(describe(clientWith(() => stream('data: [DONE]\n\n'))), { code: ErrorCode.MODEL_FAILED }));

test('reports MODEL_TIMEOUT when the server stays silent', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const client = clientWith((_, __, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
    queueMicrotask(() => t.mock.timers.tick(120_000));
  }));
  await assert.rejects(describe(client), { code: ErrorCode.MODEL_TIMEOUT });
});

test('never contacts another computer', async () => {
  let wasCalled = false;
  const client = clientWith(() => { wasCalled = true; }, { serverUrl: 'http://example.com' });
  await assert.rejects(describe(client), { code: ErrorCode.SERVER_UNREACHABLE });
  assert.equal(wasCalled, false);
});

test('reports SERVER_FAILED when the model list makes no sense', () =>
  assert.rejects(clientWith(() => new Response('<html>')).listModels(), { code: ErrorCode.SERVER_FAILED }));

test('does not follow a redirect, which could send the image elsewhere', async (t) => {
  const listen = async (handler) => {
    const server = createServer(handler).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    t.after(() => server.close());
    return `http://127.0.0.1:${server.address().port}`;
  };
  let wasReached = false;
  const elsewhere = await listen((_, response) => { wasReached = true; response.end(); });
  const serverUrl = await listen((_, response) => response.writeHead(307, { location: elsewhere }).end());
  const client = new VisionClient({ getSettings: () => ({ serverUrl, model: 'seer' }) });
  await assert.rejects(describe(client), { code: ErrorCode.SERVER_UNREACHABLE });
  assert.equal(wasReached, false);
});

test('keeps the last event when the stream ends without a line break', async () => {
  const client = clientWith(() => stream(event('Hello '), event('there.').trimEnd()));
  assert.equal(await describe(client), 'Hello there.');
});

test('ignores empty events', async () => {
  assert.equal(await describe(clientWith(() => stream('data:\n\n', event('ok')))), 'ok');
});

test('also retries without the reasoning option after HTTP 422', async () => {
  const client = clientWith((_, body) => ('reasoning_effort' in body ? json({}, 422) : stream(event('ok'))));
  assert.equal(await describe(client), 'ok');
});

test('uses the standard model list when the detailed one is not JSON', async () => {
  const client = clientWith((path) =>
    path === '/v1/models' ? json({ data: [{ id: 'llava' }] }) : new Response('<html>'));
  assert.deepEqual(await client.listModels(), ['llava']);
});
