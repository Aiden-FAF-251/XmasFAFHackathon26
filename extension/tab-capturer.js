import { ErrorCode, ReaderError } from './errors.js';
import { preparePage } from './page-scroller.js';
import { showTextBox } from './text-box.js';

const CAPTURE_RETRY_MS = 600; // browsers allow about two captures a second

/** @typedef {import('./reading-session.js').Capture} Capture */

/** Captures what the tab shows now. @param {number} tabId @returns {Promise<Capture>} */
export const captureCurrent = async (tabId) => {
  try {
    return await capture(tabId, await runInPage(tabId, preparePage, { shouldAdvance: false }));
  } catch (error) {
    throw asReaderError(error, ErrorCode.PROTECTED_PAGE);
  }
};

/**
 * Scrolls on and captures the next part of the page captured before.
 * @param {{pageId: string, tabId: number}} previous
 * @returns {Promise<Capture>}
 */
export const captureNext = async ({ pageId, tabId }) => {
  try {
    const { documentId, result: url } = await runInPage(tabId, () => location.href);
    if (toPageId(documentId, url) !== pageId || !(await chrome.tabs.get(tabId)).active) {
      throw new ReaderError(ErrorCode.PAGE_CHANGED);
    }
    const prepared = await runInPage(tabId, preparePage, { shouldAdvance: true });
    if (!prepared.result.hasMoved) throw new ReaderError(ErrorCode.END_OF_PAGE);
    return await capture(tabId, prepared);
  } catch (error) {
    // Access to a tab ends when it moves to another site, so a refusal here means it did.
    throw asReaderError(error, ErrorCode.PAGE_CHANGED);
  }
};

/** Shows text over the page in this tab. */
export const showText = async ({ tabId, text }) => {
  await runInPage(tabId, showTextBox, text);
};

const capture = async (tabId, { documentId, result: { url, language } }) => {
  const imageUrl = await captureTab(tabId);
  return { pageId: toPageId(documentId, url), tabId, imageUrl, language };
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

/** Browsers capture windows, not tabs, so this checks before and after that the tab is in front. */
const captureTab = async (tabId) => {
  const findWindow = async () => {
    const { active, windowId } = await chrome.tabs.get(tabId);
    if (!active) throw new ReaderError(ErrorCode.PAGE_CHANGED, 'tab is not in front');
    return windowId;
  };
  const take = async () => chrome.tabs.captureVisibleTab(await findWindow(), { format: 'png' });
  let imageUrl;
  try {
    imageUrl = await take();
  } catch (error) {
    if (!String(error).includes('MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND')) throw error;
    await new Promise((resolve) => setTimeout(resolve, CAPTURE_RETRY_MS));
    imageUrl = await take();
  }
  await findWindow();
  return imageUrl;
};

const asReaderError = (error, code) =>
  error instanceof ReaderError ? error : new ReaderError(code, String(error));
