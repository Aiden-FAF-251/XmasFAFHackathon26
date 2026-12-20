import './worker.mjs';
import { ErrorCode, ReaderError, errorCodeOf } from './errors.js';
import { errorMessage } from './messages.js';
import { Target, handleRequests, request } from './protocol.js';
import { loadSettings } from './settings.js';
import { captureCurrent, captureNext, capturePicture } from './tab-capturer.js';

const READER_PAGE = 'offscreen.html';

let pendingReaderPage = null; // set only while checking for the page or creating it

const openReaderPage = async () => {
  const pages = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (pages.length > 0) return;
  await chrome.offscreen.createDocument({
    url: READER_PAGE,
    // Not AUDIO_PLAYBACK: browsers close such a page after 30 seconds without sound.
    reasons: ['BLOBS'],
    justification: 'Resizes screenshots, sends them to the local model and speaks its replies.',
  });
};

/** Commands that arrive together share one attempt, because only one such page may exist. */
const ensureReaderPage = () => {
  pendingReaderPage ??= openReaderPage().finally(() => {
    pendingReaderPage = null;
  });
  return pendingReaderPage;
};

const NEEDS_TAB = new Set(['read-next', 'toggle-read-to-end']);

/** A shortcut pressed in the text window is meant for the web page behind it. */
const findPageTab = async (tab) => {
  if (!tab) return null;
  if (tab.url !== chrome.runtime.getURL('text-window.html')) return tab;
  try {
    const pageWindow = await chrome.windows.getLastFocused({ windowTypes: ['normal'], populate: true });
    return pageWindow.tabs?.find(({ active }) => active) ?? null;
  } catch {
    return null;
  }
};

const sendCommand = async (command, tab) => {
  try {
    const pageTab = await findPageTab(tab);
    if (NEEDS_TAB.has(command) && pageTab?.id == null) {
      throw new ReaderError(ErrorCode.PROTECTED_PAGE, 'no active page tab');
    }
    await ensureReaderPage();
    await request(Target.READER, command, {
      tabId: pageTab?.id ?? null,
      settings: await loadSettings(pageTab),
    });
  } catch (error) {
    console.error(`Command ${command} failed:`, error);
    await showNotice({ message: errorMessage(errorCodeOf(error)) });
  }
};

const showNotice = ({ message }) =>
  chrome.notifications.create({
    type: 'basic',
    iconUrl: 'icons/icon-128.png',
    title: 'Cititor RO',
    message,
  });

chrome.commands.onCommand.addListener((name, tab) => {
  if (NEEDS_TAB.has(name) || name === 'repeat' || name === 'stop') return sendCommand(name, tab);
});

let lastCapture = Promise.resolve();

/** Captures scroll the page, so the popup's and the shortcuts' must not run at the same time. */
const inTurn = (capture) => (payload) => {
  const result = lastCapture.then(() => capture(payload));
  lastCapture = result.catch(() => {}); // the next one starts even if this one fails
  return result;
};

handleRequests(Target.BROWSER, {
  captureCurrent: inTurn(captureCurrent),
  captureNext: inTurn(captureNext),
  capturePicture: inTurn(capturePicture),
  showNotice,
  openReader: ensureReaderPage,
});
