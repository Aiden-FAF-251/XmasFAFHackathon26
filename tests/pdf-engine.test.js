import assert from 'node:assert/strict';
import { test } from 'node:test';

// PDF.js expects some browser features as soon as it is loaded; these tests do not use them.
globalThis.DOMMatrix ??= class {};
globalThis.Path2D ??= class {};
globalThis.ImageData ??= class {};
const { findHeadings, toPageText } = await import('../extension/pdf_engine.js');

/** One line of a PDF page. y counts from the bottom of the page. */
const line = (str, y, height = 10) => ({ str, hasEOL: true, transform: [1, 0, 0, 1, 50, y], height });

test('joins the lines of a paragraph and separates paragraphs', () => {
  const items = [line('Conform art. 1, mun.', 700), line('Chișinău plătește.', 688), line('Alt paragraf.', 660)];
  assert.equal(toPageText(items), 'Conform art. 1, mun. Chișinău plătește.\n\nAlt paragraf.');
});

test('joins pieces of one line and words cut at its end', () => {
  const pieces = [{ ...line('Pri', 700), hasEOL: false }, line('mul rând, într-', 700), line('un text.', 688)];
  assert.equal(toPageText(pieces), 'Primul rând, într-un text.');
});

test('keeps headings and columns apart', () => {
  const items = [line('Titlu mare', 700, 16), line('Text.', 684), line('Articolul 2', 672), line('Coloana a doua', 700)];
  assert.equal(toPageText(items), 'Titlu mare\n\nText.\n\nArticolul 2\n\nColoana a doua');
});

test('leaves out page numbers, but not a page that is only a number', () => {
  assert.equal(toPageText([line('Text.', 700), line('- 12 -', 40)]), 'Text.');
  assert.equal(toPageText([line('3', 780), line('Text.', 700)]), 'Text.');
  assert.equal(toPageText([line('2024', 400)]), '2024');
  assert.equal(toPageText([]), '');
});

test('finds chapters, or articles when there are no chapters', () => {
  const law = ['Capitolul I\n\nDispoziții\n\nArticolul 1. Scop', 'CAPITOLUL II\n\narticolul 5 din lege'];
  assert.deepEqual(findHeadings(law), [
    { title: 'Capitolul I', pageNumber: 1 },
    { title: 'CAPITOLUL II', pageNumber: 2 },
  ]);
  assert.deepEqual(findHeadings(['Art. 1. Scop\n\nText']), [{ title: 'Art. 1. Scop', pageNumber: 1 }]);
  assert.deepEqual(findHeadings(['Articolul IVa nu', 'Titlul serialului']), []);
});
