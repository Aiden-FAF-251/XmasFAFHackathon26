import { cropImage } from './image-cropper.js';
import { Target, handleRequests, request } from './protocol.js';
import { ReadingSession } from './reading-session.js';
import { DEFAULT_SETTINGS } from './settings.js';
import { Speaker } from './speaker.js';
import { VisionClient } from './vision-client.js';

let settings = DEFAULT_SETTINGS; // refreshed by every command
const getSettings = () => settings;

const captureWith = (type) => async (payload) => {
  const { screenshotUrl, viewportWidth, ...capture } = await request(Target.BROWSER, type, payload);
  const blocks = [];
  for (const block of capture.blocks) {
    if (block.type === 'text') {
      blocks.push(block);
    } else {
      const imageUrl = screenshotUrl && (await cropImage(screenshotUrl, block.rect, viewportWidth));
      blocks.push({ type: 'image', imageUrl, label: block.label });
    }
  }
  return { ...capture, blocks };
};

const session = new ReadingSession({
  pages: { captureCurrent: captureWith('captureCurrent'), captureNext: captureWith('captureNext') },
  describer: new VisionClient({ getSettings }),
  voice: new Speaker({ getSettings }),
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

/** Replies as soon as the command has started; reading carries on long after. */
const command = (run) => (payload) => {
  settings = payload.settings;
  run(payload.tabId);
};

handleRequests(Target.READER, {
  'read-next': command((tabId) => session.readNext(tabId)),
  'toggle-read-to-end': command((tabId) => session.toggleReadToEnd(tabId)),
  repeat: command(() => session.repeat()),
  stop: command(() => session.stop()),
});
