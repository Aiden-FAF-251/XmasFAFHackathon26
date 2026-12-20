import './worker.mjs';
import { readPageText } from './content.js';
import { ErrorCode, ReaderError, errorCodeOf } from './errors.js';
import { errorMessage } from './messages.js';
import { withoutFragment } from './page-address.js';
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

const openQuickAsk = async (tab) => {
  const pageTab = await findPageTab(tab);
  if (pageTab?.id == null) {
    throw new ReaderError(ErrorCode.PROTECTED_PAGE, 'no active page tab');
  }
  await chrome.scripting.executeScript({ target: { tabId: pageTab.id }, files: ['quick-ask.js'] });
};

const collectTabContext = async (tabId, windowId) => {
  const [{ result: page }] = await chrome.scripting.executeScript({ target: { tabId }, func: readPageText });
  const mainLen = page.text?.length || 0;
  const visibleLen = page.visibleText?.length || 0;
  const rawBody = mainLen >= 200 && mainLen >= visibleLen * 0.6 ? page.text : page.visibleText || page.text || '';
  const header = [
    page.title ? `Titlul paginii: ${page.title}` : '',
    page.url ? `Adresa paginii: ${withoutFragment(page.url)}` : '',
    page.metaDescription ? `Descriere site: ${page.metaDescription}` : '',
    page.headings?.length ? `Secțiuni principale: ${page.headings.join(' | ')}` : '',
    page.imageAlts?.length ? `Imagini pe pagină: ${page.imageAlts.join(' | ')}` : '',
    page.selection ? `Text selectat de utilizator:\n${page.selection}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  let imageBase64 = null;
  if (!page.hasPassword && chrome.tabs?.captureVisibleTab) {
    try {
      const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 60 });
      if (dataUrl && dataUrl.length <= 4_000_000) imageBase64 = dataUrl;
    } catch {
      // Text context alone still works if screenshot capture is unavailable.
    }
  }
  return { header, rawBody, imageBase64 };
};

const sendCommand = async (command, tab) => {
  try {
    if (command === 'quick-ask') {
      await openQuickAsk(tab);
      return;
    }
    const pageTab = await findPageTab(tab);
    if (NEEDS_TAB.has(command) && pageTab?.id == null) {
      throw new ReaderError(ErrorCode.PROTECTED_PAGE, 'no active page tab');
    }
    await ensureReaderPage();
    await request(Target.READER, command, {
      tabId: pageTab?.id ?? null,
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
    title: 'Cititor RO',
    message,
  });

chrome.commands.onCommand.addListener((name, tab) => {
  if (name === 'quick-ask') {
    openQuickAsk(tab).catch((error) => {
      console.error('Command quick-ask failed:', error);
      showNotice({ message: errorMessage(errorCodeOf(error)) });
    });
    return;
  }
  if (name === 'quick-read') {
    openQuickRead(tab).catch((error) => {
      console.error('Command quick-read failed:', error);
      showNotice({ message: errorMessage(errorCodeOf(error)) });
    });
    return;
  }
  if (NEEDS_TAB.has(name) || name === 'repeat' || name === 'stop') return sendCommand(name, tab);
});

let lastCapture = Promise.resolve();

/** Captures scroll the page, so the popup's and the shortcuts' must not run at the same time. */
const inTurn = (capture) => (payload) => {
  const result = lastCapture.then(() => capture(payload));
  lastCapture = result.catch(() => {}); // the next one starts even if this one fails
  return result;
};

const openQuickRead = async (tab) => {
  const pageTab = await findPageTab(tab);
  if (pageTab?.id == null) {
    throw new ReaderError(ErrorCode.PROTECTED_PAGE, 'no active page tab');
  }
  await chrome.scripting.executeScript({ target: { tabId: pageTab.id }, files: ['quick-read.js'] });
};

let quickReadTabId = null;

const setQuickReadTabId = async (tabId) => {
  quickReadTabId = tabId;
  try {
    if (tabId == null) await chrome.storage?.session?.remove('quickReadTabId');
    else await chrome.storage?.session?.set({ quickReadTabId: tabId });
  } catch {
    // Session storage is optional in tests or restricted contexts.
  }
};

const getQuickReadTabId = async () => {
  if (quickReadTabId != null) return quickReadTabId;
  try {
    const saved = await chrome.storage?.session?.get('quickReadTabId');
    if (typeof saved?.quickReadTabId === 'number') {
      quickReadTabId = saved.quickReadTabId;
      return quickReadTabId;
    }
  } catch {
    // Ignore storage read errors.
  }
  return null;
};

const startQuickRead = async (tabId) => {
  await setQuickReadTabId(tabId);
  const [{ result: page }] = await chrome.scripting.executeScript({ target: { tabId }, func: readPageText });
  const blocks = page.selection ? [{ type: 'text', text: page.selection }] : page.blocks;
  if (!blocks || blocks.length === 0) return { error: 'Nu am găsit text de citit pe această pagină.' };
  const settings = await loadSettings();
  await request(Target.READER, 'player-open', {
    page: {
      key: `${tabId} ${withoutFragment(page.url || '')}`,
      tabId,
      title: String(page.title || '').slice(0, 200),
      selection: String(page.selection || ''),
      blocks: blocks.map((block) =>
        block.type === 'text' ? { ...block, text: block.text.slice(0, 500_000) } : block,
      ),
    },
    options: { speed: settings.rate || 1, filterBadWords: settings.filterBadWords ?? true, settings },
  });
  return { ok: true, state: await request(Target.READER, 'player-state') };
};

handleRequests(Target.BROWSER, {
  captureCurrent: inTurn(captureCurrent),
  captureNext: inTurn(captureNext),
  capturePicture: inTurn(capturePicture),
  showNotice,
  openReader: ensureReaderPage,
  quickReadState: async (state) => {
    const tabId = await getQuickReadTabId();
    if (tabId == null) return;
    try {
      await chrome.tabs.sendMessage(tabId, { quickReadState: state });
    } catch {
      await setQuickReadTabId(null);
    }
  },
});

// Dedicated, strictly allowlisted bridge for the injected Spotlight bars (Quick-Ask & Quick-Read).
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.tab?.id == null) return false;
  const tabId = sender.tab.id;
  const windowId = sender.tab.windowId;
  if (typeof message?.quickRead === 'string') {
    (async () => {
      try {
        if (message.quickRead === 'quick-read-open') {
          await openQuickRead(sender.tab);
          return { ok: true };
        }
        await ensureReaderPage();
        if (message.quickRead === 'quick-read-start') {
          return await startQuickRead(tabId);
        }
        if (message.quickRead === 'quick-read-sync') {
          await setQuickReadTabId(tabId);
          return { ok: true, state: await request(Target.READER, 'player-state') };
        }
        if (message.quickRead === 'quick-read-play') {
          await setQuickReadTabId(tabId);
          const current = await request(Target.READER, 'player-state');
          if (!current || current.total === 0 || current.status === 'idle') {
            return await startQuickRead(tabId);
          }
          await request(Target.READER, 'player-play');
          return { ok: true, state: await request(Target.READER, 'player-state') };
        }
        if (message.quickRead === 'quick-read-pause') {
          await setQuickReadTabId(tabId);
          await request(Target.READER, 'player-pause');
          return { ok: true, state: await request(Target.READER, 'player-state') };
        }
        if (message.quickRead === 'quick-read-prev') {
          await setQuickReadTabId(tabId);
          await request(Target.READER, 'player-previous');
          return { ok: true, state: await request(Target.READER, 'player-state') };
        }
        if (message.quickRead === 'quick-read-next') {
          await setQuickReadTabId(tabId);
          await request(Target.READER, 'player-next');
          return { ok: true, state: await request(Target.READER, 'player-state') };
        }
        if (message.quickRead === 'quick-read-speed') {
          await setQuickReadTabId(tabId);
          await request(Target.READER, 'player-speed', { speed: Number(message.speed) || 1 });
          return { ok: true, state: await request(Target.READER, 'player-state') };
        }
        if (message.quickRead === 'quick-read-raw') {
          await setQuickReadTabId(tabId);
          await request(Target.READER, 'player-raw', { isRaw: Boolean(message.isRaw) });
          return { ok: true, state: await request(Target.READER, 'player-state') };
        }
        if (message.quickRead === 'quick-read-stop') {
          if ((await getQuickReadTabId()) === tabId) await setQuickReadTabId(null);
          await request(Target.READER, 'player-pause');
          return { ok: true };
        }
        return { ok: false };
      } catch (error) {
        console.warn('Quick-read failed:', error);
        return { error: 'Nu am putut porni citirea. Verifică serverul local.' };
      }
    })().then(respond);
    return true;
  }
  if (typeof message?.quickAsk !== 'string') return false;
  (async () => {
    try {
      if (message.quickAsk === 'quick-ask-open') {
        await openQuickAsk(sender.tab);
        return { ok: true };
      }
      await ensureReaderPage();
      if (message.quickAsk === 'quick-ask-submit') {
        const context = await collectTabContext(tabId, windowId);
        return await request(Target.READER, 'quick-ask-answer', {
          context,
          question: String(message.question || '').slice(0, 4000),
        });
      }
      if (message.quickAsk === 'quick-ask-voice-start') {
        const res = await request(Target.READER, 'quick-ask-voice-start');
        if (res?.needsPermission) await chrome.tabs.create({ url: 'microphone.html' });
        return res;
      }
      if (message.quickAsk === 'quick-ask-voice-stop') {
        const context = await collectTabContext(tabId, windowId);
        return await request(Target.READER, 'quick-ask-voice-stop', { context });
      }
      if (message.quickAsk === 'quick-ask-voice-cancel') {
        await request(Target.READER, 'quick-ask-voice-cancel');
        return { ok: true };
      }
      if (message.quickAsk === 'quick-ask-stop-audio') {
        await request(Target.READER, 'stop-answer');
        return { ok: true };
      }
      return { ok: false, error: 'Comandă necunoscută.' };
    } catch (error) {
      console.warn('Quick-ask failed:', error);
      return { ok: false, error: 'Nu am putut obține răspunsul. Verifică serverul local.' };
    }
  })().then(respond);
  return true;
});
