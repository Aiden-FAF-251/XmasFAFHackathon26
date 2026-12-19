import { ErrorCode, ReaderError, errorCodeOf } from './errors.js';

/**
 * Messages between the service worker, which controls tabs, and the offscreen page,
 * which talks to the model and speaks. The text window only shows what is read. Replies carry either a value or an error code.
 */
export const Target = Object.freeze({ READER: 'reader', BROWSER: 'browser', TEXT_WINDOW: 'text-window' });

/** Sends a request and returns its value, or throws the ReaderError that the other side reported. */
export const request = async (target, type, payload = {}) => {
  const reply = await chrome.runtime.sendMessage({ target, type, payload });
  if (!reply) throw new ReaderError(ErrorCode.UNEXPECTED, `no reply to ${type}`);
  if (reply.errorCode) throw new ReaderError(reply.errorCode, reply.detail);
  return reply.value;
};

/** Answers requests sent to `target` with the handler named after their type. */
export const handleRequests = (target, handlers) => {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // Requests come only from the worker and the offscreen page, never from inside a tab.
    if (sender.tab || message.target !== target) return false;
    (async () => {
      try {
        sendResponse({ value: (await handlers[message.type](message.payload)) ?? null });
      } catch (error) {
        sendResponse({ errorCode: errorCodeOf(error), detail: String(error) });
      }
    })();
    return true;
  });
};
