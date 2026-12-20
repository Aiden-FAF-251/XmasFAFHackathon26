/** Every failure the reader can explain to the listener. */
export const ErrorCode = Object.freeze({
  PROTECTED_PAGE: 'PROTECTED_PAGE',
  PAGE_CHANGED: 'PAGE_CHANGED',
  END_OF_PAGE: 'END_OF_PAGE',
  SERVER_UNREACHABLE: 'SERVER_UNREACHABLE',
  SERVER_REFUSED: 'SERVER_REFUSED',
  SERVER_FAILED: 'SERVER_FAILED',
  NO_VISION_MODEL: 'NO_VISION_MODEL',
  MODEL_TIMEOUT: 'MODEL_TIMEOUT',
  MODEL_FAILED: 'MODEL_FAILED',
  PICTURE_NOT_VISIBLE: 'PICTURE_NOT_VISIBLE',
  NO_VOICE: 'NO_VOICE',
  UNEXPECTED: 'UNEXPECTED',
});

export class ReaderError extends Error {
  /**
   * @param {string} code one of ErrorCode
   * @param {string} [detail] technical detail for the console, never spoken
   */
  constructor(code, detail = code) {
    super(detail);
    this.name = 'ReaderError';
    this.code = code;
  }
}

export const errorCodeOf = (error) =>
  error instanceof ReaderError ? error.code : ErrorCode.UNEXPECTED;
