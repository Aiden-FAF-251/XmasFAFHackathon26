import { prepareText, speakText } from './backend-client.js';
import { cropImages } from './image-cropper.js';
import { announceSpeaking, onOtherPageSpeaking } from './one-voice.js';
import { PagePlayer } from './page-player.js';
import { Target, handleRequests, request } from './protocol.js';
import { ReadingSession } from './reading-session.js';
import { DEFAULT_SETTINGS } from './settings.js';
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

const session = new ReadingSession({
  pages: { captureCurrent: captureWith('captureCurrent'), captureNext: captureWith('captureNext') },
  describer: new VisionClient({ getSettings }),
  voice: new RomanianVoice({
    prepare: prepareText,
    speak: speakText,
    browserVoice: new Speaker({ getSettings }),
    getSettings,
  }),
  showText: async (text, language) => {
    try {
      await request(Target.TEXT_WINDOW, 'showText', { text, language });
    } catch {
      // The window is not open, which is the normal case.
    }
  },
  showNotice: async (message) => {
    try {
      await request(Target.BROWSER, 'showNotice', { message });
    } catch (error) {
      console.error('Notice not shown:', error);
    }
  },
});

const pagePlayer = new PagePlayer({
  prepare: prepareText,
  speak: speakText,
  onChange: async (state) => {
    try {
      await request(Target.POPUP, 'showState', state);
    } catch {
      // The popup is closed, which is the normal case.
    }
  },
});
let isPausedByShortcut = false; // the next press of the same shortcut resumes the player

/** Replies as soon as the command has started; reading carries on long after. */
const command = (run) => (payload) => {
  settings = payload.settings;
  isPausedByShortcut = false;
  pagePlayer.pause(); // two voices must never overlap
  announceSpeaking();
  run(payload.tabId);
};

const readToEnd = command((tabId) => session.toggleReadToEnd(tabId));

/** Pauses or resumes whatever is being read, so a listener does not have to open the popup. */
const toggleReading = (payload) => {
  if (pagePlayer.isActive) {
    pagePlayer.pause();
    isPausedByShortcut = true;
  } else if (isPausedByShortcut) {
    isPausedByShortcut = false;
    announceSpeaking();
    pagePlayer.play();
  } else {
    readToEnd(payload);
  }
};

/** Wraps a button of the popup that makes the player speak. */
const speaking = (run) => (payload) => {
  isPausedByShortcut = false;
  session.interrupt();
  announceSpeaking();
  run(payload);
};

onOtherPageSpeaking(() => {
  pagePlayer.pause();
  session.interrupt();
});

handleRequests(Target.READER, {
  'read-next': command((tabId) => session.readNext(tabId)),
  'toggle-read-to-end': toggleReading,
  repeat: command(() => session.repeat()),
  stop: command(() => session.stop()),
  'player-state': () => pagePlayer.state,
  'player-open': speaking(({ page, options }) => pagePlayer.open(page, options)),
  'player-play': speaking(() => pagePlayer.play()),
  'player-next': speaking(() => pagePlayer.next()),
  'player-previous': speaking(() => pagePlayer.previous()),
  'player-raw': speaking(({ isRaw }) => pagePlayer.setRaw(isRaw)),
  'player-pause': () => pagePlayer.pause(),
  'player-speed': ({ speed }) => pagePlayer.setSpeed(speed),
  'player-filter': ({ filterBadWords }) => {
    pagePlayer.setFilterBadWords(filterBadWords);
  },
});
