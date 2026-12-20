export const DEFAULT_SETTINGS = Object.freeze({
  serverUrl: 'http://localhost:1234',
  model: '', // empty: pick the first suitable model the server offers
  voiceName: '', // empty: pick a system voice that matches the text
  rate: 1, // for every voice, in the popup and with the shortcuts
  filterBadWords: true,
  compactMode: false, // true collapses the popup to the compact player header
  articleOnly: true, // skip buttons, sidebars, captions and keep only main article text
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
