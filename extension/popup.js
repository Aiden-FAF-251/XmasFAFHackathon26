import { prepareText } from './backend-client.js';
import { readPageText } from './content.js';
import { withoutFragment } from './page-address.js';
import {
  MAX_QUESTION_CONTEXT,
  byId,
  connectOptions,
  isActive,
  readOptions,
  showError,
  showIfServerIsOff,
  showPlayerState,
} from './player-view.js';
import { connectQuestions } from './questions.js';
import { Target, handleRequests, request } from './protocol.js';
import { loadSettings, saveSettings } from './settings.js';

const MAX_TEXT_LENGTH = 500_000; // the server accepts no more

let state = { status: 'idle', total: 0 }; // what the player last reported
let isCompactMode = false;

// Collapses the popup down to just the sticky playback header.
const applyCompactMode = (isCompact) => {
  isCompactMode = Boolean(isCompact);
  document.body.classList.toggle('is-compact', isCompactMode);
  byId('popup-details').hidden = isCompactMode;
  const toggle = byId('btn-compact');
  toggle.setAttribute('aria-expanded', String(!isCompactMode));
  const label = isCompactMode ? 'Extinde panoul' : 'Restrânge panoul';
  toggle.setAttribute('aria-label', label);
  toggle.title = label;
};

const toggleCompactMode = async () => {
  const next = !isCompactMode;
  applyCompactMode(next);
  await saveSettings({ compactMode: next });
};

const showState = (newState) => {
  if (!newState) return;
  state = newState;
  showPlayerState(state);
};

/** The player lives in the offscreen page, so it keeps reading when this popup closes. */
const tellPlayer = async (type, payload) => {
  try {
    await request(Target.BROWSER, 'openReader');
    return await request(Target.READER, type, payload);
  } catch (error) {
    console.error(`${type} failed:`, error);
    showError('failed');
    return null;
  }
};

/** @returns {Promise<object | null>} what readPageText returns, with the tab; null if not readable */
const readPage = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPageText });
    return { ...result, tabId: tab.id, key: `${tab.id} ${withoutFragment(result.url)}` };
  } catch (error) {
    console.warn('Page not readable:', error);
    showError('protected-page');
    return null;
  }
};

const playOrPause = async () => {
  if (isActive(state)) {
    await tellPlayer('player-pause');
    return;
  }
  const page = await readPage();
  if (!page) return;
  const isSameText = !page.selection || page.selection === state.selection;
  if (state.total > 0 && state.pageKey === page.key && isSameText) {
    await tellPlayer('player-play');
    return;
  }
  const blocks = page.selection ? [{ type: 'text', text: page.selection }] : page.blocks;
  if (blocks.length === 0) {
    showError('no-text');
    return;
  }
  await tellPlayer('player-open', {
    page: {
      key: page.key,
      tabId: page.tabId,
      title: page.title,
      selection: page.selection,
      blocks: blocks.map((block) =>
        block.type === 'text' ? { ...block, text: block.text.slice(0, MAX_TEXT_LENGTH) } : block,
      ),
    },
    options: { ...readOptions(), settings: await loadSettings() },
  });
};

const expandAbbreviations = async (text) => {
  const trimmed = text.trim();
  if (!trimmed) return '';
  try {
    const chunks = await prepareText(trimmed, { filterBadWords: readOptions().filterBadWords });
    const normalized = chunks.map((chunk) => chunk.normalized).filter(Boolean).join(' ');
    return normalized || trimmed;
  } catch {
    return trimmed;
  }
};

const readContext = async () => {
  const page = await readPage();
  if (!page) return null;
  // Use mainText when it captures most of the page; otherwise fall back to full visibleText
  // so landing pages (like university/gov portals) do not lose hero banners, cards, or lists.
  const mainLen = page.text?.length || 0;
  const visibleLen = page.visibleText?.length || 0;
  const rawBody = mainLen >= 200 && mainLen >= visibleLen * 0.6 ? page.text : page.visibleText || page.text || '';
  const expandedBody = await expandAbbreviations(rawBody.slice(0, MAX_QUESTION_CONTEXT));
  const expandedSelection = page.selection ? await expandAbbreviations(page.selection) : '';
  const header = [
    page.title ? `Titlul paginii: ${page.title}` : '',
    page.url ? `Adresa paginii: ${withoutFragment(page.url)}` : '',
    page.metaDescription ? `Descriere site: ${page.metaDescription}` : '',
    page.headings?.length ? `Secțiuni principale: ${page.headings.join(' | ')}` : '',
    page.imageAlts?.length ? `Imagini pe pagină: ${page.imageAlts.join(' | ')}` : '',
    expandedSelection ? `Text selectat de utilizator:\n${expandedSelection}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const fullText = [header, expandedBody].filter(Boolean).join('\n\n');
  const isCut = fullText.length > MAX_QUESTION_CONTEXT;
  let imageBase64 = null;
  if (!page.hasPassword && chrome.tabs?.captureVisibleTab) {
    try {
      const dataUrl = await chrome.tabs.captureVisibleTab({ format: 'jpeg', quality: 60 });
      if (dataUrl && dataUrl.length <= 4_000_000) imageBase64 = dataUrl;
    } catch {
      // Text context alone still works if screenshot capture is unavailable.
    }
  }
  return {
    text: fullText.slice(0, MAX_QUESTION_CONTEXT),
    imageBase64,
    note: isCut ? 'doar începutul paginii (12.000 de caractere)' : '',
  };
};

byId('btn-play')?.addEventListener('click', playOrPause);
byId('btn-prev')?.addEventListener('click', () => tellPlayer('player-previous'));
byId('btn-next')?.addEventListener('click', () => tellPlayer('player-next'));
byId('btn-raw')?.addEventListener('click', () => tellPlayer('player-raw', { isRaw: !state.isRaw }));
byId('btn-compact')?.addEventListener('click', toggleCompactMode);
const questions = connectQuestions({
  readContext,
  pauseReading: () => {}, // the offscreen page pauses when it is told that others need silence
  speak: (text) => tellPlayer('speak-answer', { text, options: readOptions() }),
  stopSpeaking: () => tellPlayer('stop-answer'),
});
handleRequests(Target.POPUP, {
  showState,
  showAnswerState: ({ active }) => questions.setSpeaking(active),
});

const initialSettings = await loadSettings();
applyCompactMode(initialSettings.compactMode);

await connectOptions({
  onSpeed: (speed) => tellPlayer('player-speed', { speed }),
  onFilter: (filterBadWords) => tellPlayer('player-filter', { filterBadWords }),
});
showState(await tellPlayer('player-state'));
await showIfServerIsOff();
