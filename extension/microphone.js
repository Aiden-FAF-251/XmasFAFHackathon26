const MAX_RECORDING_MS = 60_000; // in case the listener forgets to stop it
const BEEP_SECONDS = 0.15;

export class MicrophoneError extends Error {
  /** @param {'microphone-denied' | 'no-microphone'} code @param {string} detail for the console */
  constructor(code, detail) {
    super(detail);
    this.name = 'MicrophoneError';
    this.code = code;
  }
}

export const isMicrophoneAllowed = async () =>
  (await navigator.permissions.query({ name: 'microphone' })).state === 'granted';

/** Opens the microphone. The browser asks the listener first, if they have not allowed it yet. */
export const openMicrophone = async () => {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (error) {
    throw new MicrophoneError(error.name === 'NotAllowedError' ? 'microphone-denied' : 'no-microphone', String(error));
  }
};

export const closeMicrophone = (stream) => {
  for (const track of stream.getTracks()) track.stop();
};

/** A short sound tells a listener who cannot see the button when to speak. */
export const beep = async (frequency) => {
  const audio = new AudioContext();
  const tone = new OscillatorNode(audio, { frequency });
  const volume = new GainNode(audio, { gain: 0.2 });
  tone.connect(volume).connect(audio.destination);
  const ended = new Promise((resolve) => {
    tone.addEventListener('ended', resolve);
  });
  tone.start();
  tone.stop(audio.currentTime + BEEP_SECONDS);
  await ended;
  await audio.close();
};

/**
 * Records until stop is called. The sound stays in memory and is never saved.
 * @param {MediaStream} stream from openMicrophone; closed when the recording ends
 * @returns {{stop: () => void, finished: Promise<Blob>}}
 */
export const startRecording = (stream, maxMs = MAX_RECORDING_MS) => {
  const recorder = new MediaRecorder(stream);
  const parts = [];
  const stop = () => {
    if (recorder.state !== 'inactive') recorder.stop();
  };
  const timer = setTimeout(stop, maxMs);
  const finished = new Promise((resolve) => {
    recorder.addEventListener('dataavailable', ({ data }) => parts.push(data));
    recorder.addEventListener('stop', () => {
      clearTimeout(timer);
      closeMicrophone(stream);
      resolve(new Blob(parts, { type: recorder.mimeType }));
    });
  });
  recorder.start();
  return { stop, finished };
};
