import { shrinkImage } from './image-resizer.js';
import { Target, handleRequests, request } from './protocol.js';
import { ReadingSession } from './reading-session.js';
import { DEFAULT_SETTINGS } from './settings.js';
import { Speaker } from './speaker.js';
import { VisionClient } from './vision-client.js';

let settings = DEFAULT_SETTINGS; // refreshed by every command
const getSettings = () => settings;

const captureWith = (type) => async (payload) => {
  const capture = await request(Target.BROWSER, type, payload);
  return { ...capture, imageUrl: await shrinkImage(capture.imageUrl) };
};

const session = new ReadingSession({
  pages: { captureCurrent: captureWith('captureCurrent'), captureNext: captureWith('captureNext') },
  describer: new VisionClient({ getSettings }),
  voice: new Speaker({ getSettings }),
  showText: async (tabId, text) => {
    try {
      await request(Target.BROWSER, 'showText', { tabId, text });
    } catch (error) {
      console.warn('Text not shown:', error); // the page may be gone; keep reading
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
