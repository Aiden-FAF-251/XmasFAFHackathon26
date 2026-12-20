import {effective,siteFor} from './modes.mjs';
export const DEFAULT_SETTINGS = Object.freeze({
  serverUrl: 'http://127.0.0.1:8082',
  model: '', // empty: pick the first suitable model the server offers
  voiceName: '', // empty: pick a system voice that matches the text
  rate: 1, // for every voice, in the popup and with the shortcuts
  filterBadWords: false,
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

export async function loadSettings(tab) {
  const settings = await chrome.storage.local.get(DEFAULT_SETTINGS);
  const site = /^https?:/.test(tab?.url || '') ? siteFor(tab.url) : null;
  const values = await chrome.storage.local.get(site ? ['always',site] : ['always']);
  const mode = effective(site ? values[site] : null, values.always);
  return {...settings, filterBadWords:mode.filter, filterSkip:mode.skip};
}

export const saveSettings = (settings) => chrome.storage.local.set(settings);
