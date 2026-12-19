import { errorCodeOf } from './errors.js';
import { errorMessage } from './messages.js';
import { Target, handleRequests, request } from './protocol.js';
import { loadSettings } from './settings.js';
import { captureCurrent, captureNext, showText } from './tab-capturer.js';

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

const sendCommand = async (command, tab) => {
  try {
    await ensureReaderPage();
    await request(Target.READER, command, {
      tabId: tab.id,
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
handleRequests(Target.BROWSER, { captureCurrent, captureNext, showText, showNotice });
