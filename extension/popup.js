import { filterPageItems } from './article-cleaner.js';
import { extractArticle } from './backend-client.js';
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
let isOpening = false; // guards against rapid double-clicks before offscreen reports 'preparing'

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

const isArticleOnlyEnabled = () => Boolean(byId('article-only-toggle')?.checked);

/** @returns {Promise<object | null>} what readPageText returns, with the tab; null if not readable */
const readPage = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const articleOnly = isArticleOnlyEnabled();
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: readPageText,
      args: [{ articleOnly }],
    });
    const mode = articleOnly ? 'article' : 'full';
    return { ...result, articleOnly, tabId: tab.id, key: `${tab.id} ${withoutFragment(result.url)} ${mode}` };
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
  if (isOpening) return;
  isOpening = true;
  try {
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
    // Pass items to offscreen PagePlayer so AI filtering keeps running even if the popup closes.
    await tellPlayer('player-open', {
      page: {
        key: page.key,
        tabId: page.tabId,
        url: page.url,
        title: page.title,
        articleOnly: page.articleOnly,
        selection: page.selection,
        items: page.selection ? null : page.items,
        blocks: blocks.map((block) =>
          block.type === 'text' ? { ...block, text: block.text.slice(0, MAX_TEXT_LENGTH) } : block,
        ),
      },
      options: { ...readOptions(), settings: await loadSettings() },
    });
  } finally {
    isOpening = false;
  }
};

const readContext = async () => {
  const page = await readPage();
  if (!page) return null;
  let text = page.text;
  if (page.articleOnly && !page.selection) {
    // Use fast heuristics only here so Q&A doesn't run two LLM calls back-to-back.
    const filtered = await filterPageItems(page, { extract: extractArticle, useAi: false });
    if (filtered.text) text = filtered.text;
  }
  const isCut = text.length > MAX_QUESTION_CONTEXT;
  return {
    text: text.slice(0, MAX_QUESTION_CONTEXT),
    note: isCut ? 'doar începutul paginii (12.000 de caractere)' : '',
  };
};

byId('btn-play').addEventListener('click', playOrPause);
byId('btn-prev').addEventListener('click', () => tellPlayer('player-previous'));
byId('btn-next').addEventListener('click', () => tellPlayer('player-next'));
byId('btn-raw').addEventListener('click', () => tellPlayer('player-raw', { isRaw: !state.isRaw }));
byId('btn-compact').addEventListener('click', toggleCompactMode);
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

const articleToggle = byId('article-only-toggle');
if (articleToggle) {
  articleToggle.checked = initialSettings.articleOnly;
  articleToggle.addEventListener('change', async ({ target }) => {
    await saveSettings({ articleOnly: target.checked });
    // If actively reading, immediately reload with the newly chosen extraction mode.
    if (isActive(state)) {
      await tellPlayer('player-pause');
      state = { ...state, status: 'paused' };
      await playOrPause();
    }
  });
}

await connectOptions({
  onSpeed: (speed) => tellPlayer('player-speed', { speed }),
  onFilter: (filterBadWords) => tellPlayer('player-filter', { filterBadWords }),
});
showState(await tellPlayer('player-state'));
await showIfServerIsOff();
