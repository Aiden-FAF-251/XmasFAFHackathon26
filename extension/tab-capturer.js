import { ErrorCode, ReaderError } from './errors.js';
import { preparePage } from './page-scroller.js';
import { readVisibleBlocks } from './page-text.js';
import { showTextBox } from './text-box.js';

const CAPTURE_RETRY_MS = 600; // browsers allow about two captures a second

/**
 * A part of a page before its images are cut out of the screenshot. screenshotUrl is '' when the
 * part has no images.
 * @typedef {{pageId: string, tabId: number, title: string, language: string, blocks: object[],
 *   screenshotUrl: string, viewportWidth: number}} RawCapture
 */

/** Captures what the tab shows now. @param {number} tabId @returns {Promise<RawCapture>} */
export const captureCurrent = async (tabId) => {
  try {
    const prepared = await runInPage(tabId, preparePage, { shouldAdvance: false });
    return await capture(tabId, prepared, true);
  } catch (error) {
    throw asReaderError(error, ErrorCode.PROTECTED_PAGE);
  }
};

/**
 * Scrolls on and captures the next part of the page captured before.
 * @param {{pageId: string, tabId: number}} previous
 * @returns {Promise<RawCapture>}
 */
export const captureNext = async ({ pageId, tabId }) => {
  try {
    const { documentId, result: url } = await runInPage(tabId, () => location.href);
    if (toPageId(documentId, url) !== pageId || !(await chrome.tabs.get(tabId)).active) {
      throw new ReaderError(ErrorCode.PAGE_CHANGED);
    }
    const prepared = await runInPage(tabId, preparePage, { shouldAdvance: true });
    if (!prepared.result.hasMoved) throw new ReaderError(ErrorCode.END_OF_PAGE);
    return await capture(tabId, prepared, false);
  } catch (error) {
    // Access to a tab ends when it moves to another site, so a refusal here means it did.
    throw asReaderError(error, ErrorCode.PAGE_CHANGED);
  }
};

/** Shows text over the page in this tab. */
export const showText = async ({ tabId, text }) => {
  await runInPage(tabId, showTextBox, text);
};

const capture = async (tabId, { documentId, result }, isFirst) => {
  const { url, title, language, isAtEnd, bottom, viewportWidth } = result;
  const reading = await runInPage(tabId, readVisibleBlocks, { isFirst, isAtEnd, bottom });
  const blocks = reading.result;
  if (!blocks) throw new ReaderError(ErrorCode.UNEXPECTED, 'page text could not be read');
  const hasImages = blocks.some(({ type }) => type === 'image');
  const screenshotUrl = hasImages ? await captureTab(tabId) : '';
  await findWindow(tabId); // fails if the user has switched tabs
  const pageId = toPageId(documentId, url);
  return { pageId, tabId, title, language, blocks, screenshotUrl, viewportWidth };
};

/**
 * Includes the address because web apps change pages without loading a new document. Plain
 * fragments are left out: many pages update them while scrolling.
 */
const toPageId = (documentId, url) => `${documentId} ${url.replace(/#(?![/!]).*$/u, '')}`;

const runInPage = async (tabId, func, ...args) => {
  const [injection] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return injection;
};

const findWindow = async (tabId) => {
  const { active, windowId } = await chrome.tabs.get(tabId);
  if (!active) throw new ReaderError(ErrorCode.PAGE_CHANGED, 'tab is not in front');
  return windowId;
};

/** Browsers capture windows, not tabs, so the tab must be in front before and after. */
const captureTab = async (tabId) => {
  const take = async () => chrome.tabs.captureVisibleTab(await findWindow(tabId), { format: 'png' });
  try {
    return await take();
  } catch (error) {
    if (!String(error).includes('MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND')) throw error;
    await new Promise((resolve) => setTimeout(resolve, CAPTURE_RETRY_MS));
    return take();
  }
};

const asReaderError = (error, code) =>
  error instanceof ReaderError ? error : new ReaderError(code, String(error));
