import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withoutMarkdown } from '../extension/answer-text.js';

test('removes bold, headings, bullets and code marks', () => {
  const answer = '## Rezumat\n\n1. **Cererea:** la primărie.\n* Taxa este `50` de lei.\n  - Prin poștă.';
  assert.equal(withoutMarkdown(answer), 'Rezumat\n\n1. Cererea: la primărie.\nTaxa este 50 de lei.\nPrin poștă.');
});

test('keeps dashes, signs and numbers that belong to the text', () => {
  const answer = 'Între 10-12 grade, adică 5 * 2 sau -3.\n-5 grade noaptea.';
  assert.equal(withoutMarkdown(answer), answer);
});
