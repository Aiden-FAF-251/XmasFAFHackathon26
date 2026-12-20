import { prepareText, speakText } from './backend-client.js';
import { cropImage, cropImages } from './image-cropper.js';
import { messages } from './messages.js';
import { announceSpeaking, onOtherPageSpeaking } from './one-voice.js';
import { PagePlayer } from './page-player.js';
import { Target, handleRequests, request } from './protocol.js';
import { ReadingSession } from './reading-session.js';
import { DEFAULT_SETTINGS, loadSettings } from './settings.js';
import { RomanianVoice } from './romanian-voice.js';
import { Speaker } from './speaker.js';
import { VisionClient } from './vision-client.js';

let settings = DEFAULT_SETTINGS; // refreshed by every command
const getSettings = () => settings;

const captureWith = (type) => async (payload) => {
  const { screenshotUrl, viewportWidth, ...capture } = await request(Target.BROWSER, type, payload);
  const imageRects = capture.blocks.filter(({ type: kind }) => kind === 'image').map(({ rect }) => rect);
  const cropped = screenshotUrl && imageRects.length > 0
    ? await cropImages(screenshotUrl, imageRects, viewportWidth)
    : imageRects.map(() => '');
  let imageIndex = 0;
  const blocks = capture.blocks.map((block) =>
    block.type === 'text'
      ? block
      : { type: 'image', imageUrl: cropped[imageIndex++], label: block.label },
  );
  return { ...capture, blocks };
};

const visionClient = new VisionClient({ getSettings });

/** Describes one picture of the page that the popup is reading. */
const describePicture = async (picture, { tabId, title }, signal) => {
  const { screenshotUrl, rect, viewportWidth } = await request(Target.BROWSER, 'capturePicture', { tabId, picture });
  signal.throwIfAborted();
  const imageUrl = await cropImage(
    screenshotUrl,
    { ...rect, isCutAbove: picture.top > 0, isCutBelow: picture.hasMore },
    viewportWidth,
  );
  const image = { imageUrl, label: picture.label, pageTitle: title };
  let description = '';
  for await (const text of visionClient.describe(image, signal)) description += text;
  return description;
};

const showNotice = async (message) => {
  try {
    await request(Target.BROWSER, 'showNotice', { message });
  } catch (error) {
    console.error('Notice not shown:', error);
  }
};

const session = new ReadingSession({
  pages: { captureCurrent: captureWith('captureCurrent'), captureNext: captureWith('captureNext') },
  describer: visionClient,
  voice: new RomanianVoice({
    prepare: prepareText,
    speak: speakText,
    browserVoice: new Speaker({ getSettings }),
    getSettings,
  }),
  showText: async (text) => {
    try {
      await request(Target.TEXT_WINDOW, 'showText', { text });
    } catch {
      // The window is not open, which is the normal case.
    }
  },
  showNotice,
});

const pagePlayer = new PagePlayer({
  prepare: prepareText,
  speak: speakText,
  describe: describePicture,
  onChange: async (state) => {
    try {
      await request(Target.POPUP, 'showState', state);
    } catch {
      // The popup is closed, which is the normal case.
    }
  },
});

/** Reads answers to questions, so that the place on the page is not lost. */
const answerPlayer = new PagePlayer({
  prepare: prepareText,
  speak: speakText,
  onChange: ({ status, error }) => {
    if (status !== 'error') return;
    console.error('Answer not spoken:', error);
    showNotice(messages.answerNotSpoken);
  },
});
let pausedByShortcut = null; // the player that the next press of the same shortcut resumes

/** Replies as soon as the command has started; reading carries on long after. */
const command = (run) => (payload) => {
  settings = payload.settings;
  pausedByShortcut = null;
  pagePlayer.pause(); // two voices must never overlap
  answerPlayer.pause();
  announceSpeaking();
  run(payload.tabId);
};

const readToEnd = command((tabId) => session.toggleReadToEnd(tabId));

/** Pauses or resumes whatever is being read, so a listener does not have to open the popup. */
const toggleReading = (payload) => {
  const active = [answerPlayer, pagePlayer].find((player) => player.isActive);
  if (active) {
    active.pause();
    pausedByShortcut = active;
  } else if (pausedByShortcut) {
    const player = pausedByShortcut;
    pausedByShortcut = null;
    announceSpeaking();
    player.play();
  } else {
    readToEnd(payload);
  }
};

/** Wraps a button of the popup that makes a player speak. */
const speaking = (run, silenced = answerPlayer) => (payload) => {
  pausedByShortcut = null;
  silenced.pause();
  session.interrupt();
  announceSpeaking();
  run(payload);
};

onOtherPageSpeaking(() => {
  pagePlayer.pause();
  answerPlayer.pause();
  session.interrupt();
});

handleRequests(Target.READER, {
  'read-next': command((tabId) => session.readNext(tabId)),
  'toggle-read-to-end': toggleReading,
  repeat: command(() => session.repeat()),
  stop: command(() => session.stop()),
  'player-state': () => pagePlayer.state,
  'player-open': speaking(({ page, options }) => {
    settings = options.settings;
    pagePlayer.open(page, options);
  }),
  'player-play': speaking(() => pagePlayer.play()),
  'player-next': speaking(() => pagePlayer.next()),
  'player-previous': speaking(() => pagePlayer.previous()),
  'player-raw': speaking(({ isRaw }) => pagePlayer.setRaw(isRaw)),
  'speak-answer': speaking(({ text, options }) => {
    answerPlayer.open({ key: 'answer', selection: '', blocks: [{ type: 'text', text }] }, options);
  }, pagePlayer),
  'player-pause': () => pagePlayer.pause(),
  'player-speed': ({ speed }) => {
    pagePlayer.setSpeed(speed);
    answerPlayer.setSpeed(speed);
  },
  'player-filter': ({ filterBadWords }) => {
    settings = {...settings,filterBadWords};
    pagePlayer.setFilterBadWords(filterBadWords);
    answerPlayer.setFilterBadWords(filterBadWords);
  },
});

// Keep background playback synchronized even after the reader popup is closed.
chrome.storage.onChanged.addListener(async (changes,area)=>{
  if (area!=='local') return;
  const key=pagePlayer.state.pageKey || '';
  const url=key.slice(key.indexOf(' ')+1);
  const site=/^https?:/.test(url) ? new URL(url).origin.replace(/:\d+$/,'')+'/*' : null;
  if (!changes.always && !changes[site]) return;
  const updated=await loadSettings({url});
  settings={...settings,filterBadWords:updated.filterBadWords,filterSkip:updated.filterSkip};
  pagePlayer.setFilterBadWords(settings.filterBadWords);
  answerPlayer.setFilterBadWords(settings.filterBadWords);
});
