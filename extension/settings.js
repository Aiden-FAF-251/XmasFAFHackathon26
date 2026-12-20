export const DEFAULT_SETTINGS = Object.freeze({
  serverUrl: 'http://localhost:1234',
  model: '', // empty: pick the first suitable model the server offers
  voiceName: '', // empty: pick a system voice that matches the page language
  rate: 1,
  playerSpeed: 1, // of the Romanian voice in the popup
  filterBadWords: true,
});

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

/**
 * Screenshots may only go to this computer, so any other address is rejected.
 * @returns {string | null} the server origin, or null when it is not a local http address
 */
export const parseLocalServerUrl = (input) => {
  if (typeof input !== 'string') return null;
  const url = URL.parse(input.trim());
  return url?.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname) ? url.origin : null;
};

export const loadSettings = () => chrome.storage.local.get(DEFAULT_SETTINGS);

export const saveSettings = (settings) => chrome.storage.local.set(settings);
