import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { preparePage } from '../extension/page-scroller.js';

const BROWSER_GLOBALS = ['document', 'getComputedStyle', 'innerHeight', 'innerWidth', 'location', 'requestAnimationFrame'];

afterEach(() => {
  for (const name of BROWSER_GLOBALS) delete globalThis[name];
});

/** Just enough of a web page for preparePage to run in Node. */
const languageOf = async (text, lang) => {
  const root = { scrollHeight: 2_000, clientHeight: 800, scrollTop: 0, lang };
  const body = { innerText: text };
  const document = { scrollingElement: root, documentElement: root, body, images: [], title: '' };
  Object.assign(globalThis, {
    document,
    getComputedStyle: () => ({ overflowY: 'visible' }),
    innerHeight: 800,
    innerWidth: 1_200,
    location: { href: 'https://site.test/' },
    requestAnimationFrame: (callback) => setTimeout(callback, 0),
  });
  return (await preparePage({ shouldAdvance: false })).language;
};

test('recognises Romanian on a page that says it is in English', async () => {
  assert.equal(await languageOf('Cererea se depune la primărie în zece zile și se examinează gratuit.', 'en'), 'ro');
});

test('recognises Romanian written without diacritics', async () => {
  const text = 'Cererea se depune la primarie in zece zile si se examineaza gratuit. Actele sunt primite din data de azi.';
  assert.equal(await languageOf(text, 'en'), 'ro');
});

test('keeps the declared language of other pages', async () => {
  const pages = [
    ['en', 'The request is sent to the town hall in ten days, and the answer is free for everyone.'],
    ['es', 'Este artículo es para los que quieren saber si la ley se aplica en este caso o no.'],
    ['it', 'Le persone care alla famiglia si trovano qui, e non si sa se la legge si applica.'],
    ['fr', 'Cet article est pour ceux qui veulent savoir si la loi est applicable dans ce cas.'],
  ];
  for (const [lang, text] of pages) assert.equal(await languageOf(text, lang), lang);
});
