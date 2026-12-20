import { ErrorCode, ReaderError } from './errors.js';
import { withoutFragment } from './page-address.js';
import { preparePage } from './page-scroller.js';
import { readVisibleBlocks } from './page-text.js';
import { hidePicture, measurePicture, showPicture } from './picture-finder.js';
import { DEFAULT_SETTINGS } from './settings.js';

const CAPTURE_RETRY_MS = 600; // browsers allow about two captures a second

/**
 * A part of a page before its images are cut out of the screenshot. screenshotUrl is '' when the
 * part has no images or no screenshot could be taken.
 * @typedef {{pageId: string, tabId: number, title: string, blocks: object[],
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
    if (toPageId(prepared.documentId, prepared.result.url) !== pageId) {
      throw new ReaderError(ErrorCode.PAGE_CHANGED);
    }
    if (!prepared.result.hasMoved) throw new ReaderError(ErrorCode.END_OF_PAGE);
    return await capture(tabId, prepared, false);
  } catch (error) {
    // Access to a tab ends when it moves to another site, so a refusal here means it did.
    throw asReaderError(error, ErrorCode.PAGE_CHANGED);
  }
};

const readArticleOnlySetting = async () => {
  try {
    if (!chrome.storage?.local) return DEFAULT_SETTINGS.articleOnly;
    const { articleOnly } = await chrome.storage.local.get({ articleOnly: DEFAULT_SETTINGS.articleOnly });
    return Boolean(articleOnly);
  } catch {
    return DEFAULT_SETTINGS.articleOnly;
  }
};

const capture = async (tabId, { documentId, result }, isFirst) => {
  const { url, title, isAtEnd, isDrawn, bottom, viewportWidth } = result;
  const articleOnly = await readArticleOnlySetting();
  const reading = await runInPage(tabId, readVisibleBlocks, { isFirst, isAtEnd, bottom, articleOnly });
  if (reading.documentId !== documentId) throw new ReaderError(ErrorCode.PAGE_CHANGED);
  const blocks = reading.result;
  if (!blocks) throw new ReaderError(ErrorCode.UNEXPECTED, 'page text could not be read');
  const hasImages = blocks.some(({ type }) => type === 'image');
  const screenshotUrl = hasImages && isDrawn ? await captureTab(tabId) : '';
  await findWindow(tabId); // fails if the user has switched tabs
  const pageId = toPageId(documentId, url);
  return { pageId, tabId, title, blocks, screenshotUrl, viewportWidth };
};

/**
 * Takes a screenshot with one picture of the page in view, then scrolls back.
 * @param {{tabId: number, picture: {id: number, top: number, height: number}}} payload
 * @returns {Promise<{screenshotUrl: string, rect: object, viewportWidth: number}>} rect is where the
 *   picture is in the screenshot
 */
export const capturePicture = async ({ tabId, picture }) => {
  try {
    await findWindow(tabId);
    await runInPage(tabId, showPicture, picture);
    try {
      const { result: page } = await runInPage(tabId, preparePage, { shouldAdvance: false });
      const { result: rect } = await runInPage(tabId, measurePicture, picture);
      const screenshotUrl = rect && page.isDrawn ? await captureTab(tabId) : '';
      await findWindow(tabId); // fails if the user has switched tabs
      if (!screenshotUrl) throw new ReaderError(ErrorCode.PICTURE_NOT_VISIBLE);
      return { screenshotUrl, rect, viewportWidth: page.viewportWidth };
    } finally {
      await runInPage(tabId, hidePicture);
    }
  } catch (error) {
    throw new ReaderError(ErrorCode.PICTURE_NOT_VISIBLE, String(error));
  }
};

const toPageId = (documentId, url) => `${documentId} ${withoutFragment(url)}`;

const runInPage = async (tabId, func, ...args) => {
  const [injection] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return injection;
};

const findWindow = async (tabId) => {
  const { active, windowId } = await chrome.tabs.get(tabId);
  if (!active) throw new ReaderError(ErrorCode.PAGE_CHANGED, 'tab is not in front');
  return windowId;
};

/**
 * Browsers capture windows, not tabs, so the tab must be in front before and after. Captures can
 * also fail when they come too fast or the window is covered.
 * @returns {Promise<string>} '' if there is no screenshot, so that the text can still be read
 */
const captureTab = async (tabId) => {
  const take = async () => {
    const windowId = await findWindow(tabId);
    try {
      return await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
    } catch (error) {
      console.warn('No screenshot:', error);
      return '';
    }
  };
  const screenshotUrl = await take();
  if (screenshotUrl) return screenshotUrl;
  await new Promise((resolve) => setTimeout(resolve, CAPTURE_RETRY_MS));
  return take();
};

const asReaderError = (error, code) =>
  error instanceof ReaderError ? error : new ReaderError(code, String(error));
