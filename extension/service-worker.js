import { errorCodeOf } from './errors.js';
import { errorMessage } from './messages.js';
import { Target, handleRequests, request } from './protocol.js';
import { loadSettings } from './settings.js';
import { captureCurrent, captureNext } from './tab-capturer.js';

const READER_PAGE = 'offscreen.html';

let pendingReaderPage = null; // set only while the page is being created

const ensureReaderPage = async () => {
  // A page that is still loading already counts as existing, but cannot receive commands yet.
  if (!pendingReaderPage && (await chrome.offscreen.hasDocument())) return;
  pendingReaderPage ??= chrome.offscreen.createDocument({
    url: READER_PAGE,
    reasons: ['BLOBS'],
    justification: 'Resizes screenshots, sends them to the local model and speaks its replies.',
  });
  try {
    await pendingReaderPage;
  } finally {
    pendingReaderPage = null;
  }
};

/** A shortcut pressed in the text window is meant for the web page behind it. */
const findPageTab = async (tab) => {
  if (tab.url !== chrome.runtime.getURL('text-window.html')) return tab;
  const pageWindow = await chrome.windows.getLastFocused({ windowTypes: ['normal'], populate: true });
  return pageWindow.tabs.find(({ active }) => active);
};

const sendCommand = async (command, tab) => {
  try {
    const pageTab = await findPageTab(tab);
    await ensureReaderPage();
    await request(Target.READER, command, {
      tabId: pageTab.id,
      settings: await loadSettings(),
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
    title: 'Spoken Page Reader',
    message,
  });

chrome.commands.onCommand.addListener(sendCommand);
chrome.action.onClicked.addListener((tab) => sendCommand('read-next', tab));
handleRequests(Target.BROWSER, { captureCurrent, captureNext, showNotice });
