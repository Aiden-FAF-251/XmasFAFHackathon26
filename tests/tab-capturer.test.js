import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ErrorCode } from '../extension/errors.js';
import { readVisibleBlocks } from '../extension/page-text.js';
import { captureCurrent, captureNext, capturePicture } from '../extension/tab-capturer.js';

const TAB = 7;
let browser;

beforeEach(() => {
  browser = { url: 'https://site.test/a', documentId: 'doc', isActive: true, hasMoved: true, isDrawn: true, blocks: [{ type: 'image', rect: {} }], capture: () => 'data:image' };
  globalThis.chrome = {
    scripting: {
      executeScript: async ({ func, args }) => {
        if (browser.accessError) throw new Error(browser.accessError);
        const { documentId, url, hasMoved, isDrawn, blocks } = browser;
        if (func === readVisibleBlocks) return [{ documentId, result: blocks }];
        return [{ documentId, result: args.length > 0 ? { hasMoved, isDrawn, url, title: 'A', language: 'en', viewportWidth: 1200 } : url }];
      },
    },
    tabs: {
      get: async () => ({ active: browser.isActive, windowId: 3 }),
      captureVisibleTab: async () => browser.capture(),
    },
  };
});

test('captures the current part, then the next one', async () => {
  const first = await captureCurrent(TAB);
  const { blocks } = browser;
  assert.deepEqual(first, { pageId: 'doc https://site.test/a', tabId: TAB, title: 'A', language: 'en', blocks, screenshotUrl: 'data:image', viewportWidth: 1200 });
  assert.equal((await captureNext(first)).pageId, first.pageId);
});

test('reports the end of the page', async () => {
  const first = await captureCurrent(TAB);
  browser.hasMoved = false;
  await assert.rejects(captureNext(first), { code: ErrorCode.END_OF_PAGE });
});

test('notices a new document or address, but ignores section links', async () => {
  const first = await captureCurrent(TAB);
  browser.url = 'https://site.test/a#section-2';
  await captureNext(first);
  for (const change of [{ url: 'https://site.test/b' }, { url: 'https://site.test/a#/inbox' }, { documentId: 'other' }]) {
    Object.assign(browser, { url: 'https://site.test/a', documentId: 'doc' }, change);
    await assert.rejects(captureNext(first), { code: ErrorCode.PAGE_CHANGED });
  }
});

test('never returns a picture of another tab', async () => {
  browser.capture = () => {
    browser.isActive = false; // the user switches tabs during the capture
    return 'data:other-tab';
  };
  await assert.rejects(captureCurrent(TAB), { code: ErrorCode.PAGE_CHANGED });
});

test('explains why access was refused', async () => {
  const first = await captureCurrent(TAB);
  browser.accessError = 'Cannot access contents of the page';
  await assert.rejects(captureCurrent(TAB), { code: ErrorCode.PROTECTED_PAGE });
  await assert.rejects(captureNext(first), { code: ErrorCode.PAGE_CHANGED });
});

test('waits and retries when captures come too fast', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let attempts = 0;
  browser.capture = () => {
    attempts += 1;
    if (attempts > 1) return 'data:image';
    setImmediate(() => t.mock.timers.tick(600));
    throw new Error('This request exceeds the MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND quota.');
  };
  assert.equal((await captureCurrent(TAB)).screenshotUrl, 'data:image');
});

test('takes no screenshot when there is only text', async () => {
  browser.blocks = [{ type: 'text', text: 'Hello.' }];
  browser.capture = () => assert.fail('took a screenshot');
  assert.equal((await captureCurrent(TAB)).screenshotUrl, '');
});

test('notices a page that was replaced while scrolling', async () => {
  const first = await captureCurrent(TAB);
  const { executeScript } = chrome.scripting;
  chrome.scripting.executeScript = async (injection) => {
    if (injection.args[0]?.shouldAdvance) browser.documentId = 'other';
    return executeScript(injection);
  };
  await assert.rejects(captureNext(first), { code: ErrorCode.PAGE_CHANGED });
});

test('notices an SPA route change while scrolling', async () => {
  const first = await captureCurrent(TAB);
  const { executeScript } = chrome.scripting;
  chrome.scripting.executeScript = async (injection) => {
    if (injection.args[0]?.shouldAdvance) browser.url = 'https://site.test/b';
    return executeScript(injection);
  };
  await assert.rejects(captureNext(first), { code: ErrorCode.PAGE_CHANGED });
});

test('still returns the text when the browser cannot take a screenshot', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let attempts = 0;
  browser.capture = () => {
    attempts += 1;
    if (attempts === 1) setImmediate(() => t.mock.timers.tick(600));
    throw new Error('Failed to capture tab: image readback failed');
  };
  const { blocks, screenshotUrl } = await captureCurrent(TAB);
  assert.deepEqual({ blocks, screenshotUrl, attempts }, { blocks: browser.blocks, screenshotUrl: '', attempts: 2 });
});

test('takes no screenshot of a window that is not being drawn, as it would show an old picture', async () => {
  browser.isDrawn = false;
  browser.capture = () => assert.fail('took a screenshot');
  const { blocks, screenshotUrl } = await captureCurrent(TAB);
  assert.deepEqual({ blocks, screenshotUrl }, { blocks: browser.blocks, screenshotUrl: '' });
});

/** Answers capturePicture's page functions, and records their order. */
const setUpPicture = ({ rect = { left: 0, top: 5, right: 9, bottom: 9 }, isDrawn = true } = {}) => {
  const calls = [];
  chrome.scripting.executeScript = async ({ func }) => {
    calls.push(func.name);
    return [{ result: { measurePicture: rect, preparePage: { isDrawn, viewportWidth: 1200 } }[func.name] }];
  };
  return calls;
};
const PICTURE = { tabId: TAB, picture: { id: 0, top: 0, height: 4 } };

test('captures one picture, then puts the page back', async () => {
  const calls = setUpPicture();
  const rect = { left: 0, top: 5, right: 9, bottom: 9 };
  assert.deepEqual(await capturePicture(PICTURE), { screenshotUrl: 'data:image', rect, viewportWidth: 1200 });
  assert.deepEqual(calls, ['showPicture', 'preparePage', 'measurePicture', 'hidePicture']);
});

test('captures no picture that is gone, not drawn, or in a tab behind another', async () => {
  for (const change of [{ rect: null }, { isDrawn: false }]) {
    const calls = setUpPicture(change);
    browser.capture = () => assert.fail('took a screenshot');
    await assert.rejects(capturePicture(PICTURE), { code: ErrorCode.PICTURE_NOT_VISIBLE });
    assert.equal(calls.at(-1), 'hidePicture');
  }
  browser.isActive = false;
  const calls = setUpPicture();
  await assert.rejects(capturePicture(PICTURE), { code: ErrorCode.PICTURE_NOT_VISIBLE });
  assert.deepEqual(calls, []); // the page was not touched
});
