import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseLocalServerUrl } from '../extension/settings.js';

test('accepts only http addresses on this computer', () => {
  assert.equal(parseLocalServerUrl(' http://localhost:1234/v1 '), 'http://localhost:1234');
  assert.equal(parseLocalServerUrl('http://127.0.0.1:11434'), 'http://127.0.0.1:11434');
  for (const address of ['http://localhost.evil.com', 'http://localhost@evil.com', 'https://example.com', 'nonsense', '', null, undefined, 123, {}]) {
    assert.equal(parseLocalServerUrl(address), null, String(address));
  }
});
