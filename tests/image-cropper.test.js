import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findWholeLines } from '../extension/image-cropper.js';

const WIDTH = 4;
/** Draws one row per letter: "." is blank, "#" has text in it. */
const draw = (rows) => Uint32Array.from([...rows].flatMap((row) => (row === '#' ? [1, 0, 1, 1] : [1, 1, 1, 1])));
const trim = (rows, cut) => {
  const { top, bottom } = findWholeLines(draw(rows), WIDTH, rows.length, cut);
  return rows.slice(top, bottom);
};
const TEXT = '..###......###.....';

test('drops a line of text that is cut in half, only at edges where the picture goes on', () => {
  assert.equal(trim(`#${TEXT}#`, { isCutAbove: true, isCutBelow: true }), TEXT);
  assert.equal(trim(`#${TEXT}#`, { isCutAbove: false, isCutBelow: true }), `#${TEXT}`);
  assert.equal(trim(`${TEXT}#`, { isCutAbove: false, isCutBelow: false }), `${TEXT}#`);
});

test('leaves photos alone, as they have no blank rows', () => {
  const photo = '#'.repeat(30);
  assert.equal(trim(photo, { isCutAbove: true, isCutBelow: true }), photo);
});
