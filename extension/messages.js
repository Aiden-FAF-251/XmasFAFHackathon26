import { ErrorCode } from './errors.js';

/** Everything the reader says in its own words. Written to be heard, not read. */
export const messages = Object.freeze({
  part: (number) => `Part ${number}.`,
  endOfPage: 'End of page.',
  stopped: 'Stopped.',
  nothingNew: 'Nothing new here.',
  imageFailed: 'There is an image here that I could not describe.',
  nothingToRepeat: 'Nothing to repeat yet.',
  partLimit: (count) => `I have read ${count} parts, so I paused here. Use read to end again to continue.`,
});

const errorMessages = Object.freeze({
  [ErrorCode.PROTECTED_PAGE]: 'The browser does not let extensions read this page. Try another page.',
  [ErrorCode.PAGE_CHANGED]: 'The page changed, so I stopped reading.',
  [ErrorCode.END_OF_PAGE]: messages.endOfPage,
  [ErrorCode.SERVER_UNREACHABLE]: 'I cannot reach the model server on this computer. Start it, then try again.',
  [ErrorCode.SERVER_REFUSED]: 'The model server refused the request. It may need to allow browser extensions.',
  [ErrorCode.SERVER_FAILED]: 'The model server did not answer properly. Check that it is running and its address is right.',
  [ErrorCode.NO_VISION_MODEL]: 'The model server has no model that can see images. Install one, then try again.',
  [ErrorCode.MODEL_TIMEOUT]: 'The model took too long to answer. Try again.',
  [ErrorCode.MODEL_FAILED]: 'The model could not describe this part. Try again.',
  [ErrorCode.NO_VOICE]: 'No speech voice is working on this computer. Install a system voice, then restart the browser.',
  [ErrorCode.UNEXPECTED]: 'Something went wrong. Try again.',
});

export const errorMessage = (code) => errorMessages[code] ?? errorMessages[ErrorCode.UNEXPECTED];
