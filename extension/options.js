import { ErrorCode, errorCodeOf } from './errors.js';
import { errorMessage } from './messages.js';
import { loadSettings, parseLocalServerUrl, saveSettings } from './settings.js';
import { Speaker, onlyLocal } from './speaker.js';
import { VisionClient } from './vision-client.js';

const byId = (id) => document.getElementById(id);
const serverUrlInput = byId('server-url');
const modelSelect = byId('model');
const voiceSelect = byId('voice');
const rateInput = byId('rate');
const serverStatus = byId('server-status');

/** Screen readers announce only changes, so the old text goes first in case it is the same. */
const announce = (message, region = byId('status')) => {
  region.textContent = '';
  setTimeout(() => {
    region.textContent = message;
  }, 100);
};

const readForm = () => ({
  serverUrl: parseLocalServerUrl(serverUrlInput.value) ?? '',
  model: modelSelect.value,
  voiceName: voiceSelect.value,
  rate: rateInput.valueAsNumber,
});

const speaker = new Speaker({ getSettings: readForm });
const visionClient = new VisionClient({ getSettings: readForm });

/** Fills a list, keeping the saved choice even if it is not on offer right now. */
const fillSelect = (select, automaticLabel, options, selected) => {
  const missing = selected && !options.some(({ value }) => value === selected);
  const all = [
    { value: '', label: automaticLabel },
    ...(missing ? [{ value: selected, label: `${selected} (not available now)` }] : []),
    ...options,
  ];
  select.replaceChildren(...all.map(({ value, label }) => new Option(label, value)));
  select.value = selected;
};

const showModels = async (selected) => {
  let models = [];
  try {
    models = await visionClient.listModels();
    const isEmpty = models.length === 0;
    announce(isEmpty ? errorMessage(ErrorCode.NO_VISION_MODEL) : 'Model server found.', serverStatus);
  } catch (error) {
    announce(errorMessage(errorCodeOf(error)), serverStatus);
  }
  fillSelect(modelSelect, 'Automatic', models.map((id) => ({ value: id, label: id })), selected);
};

const showVoices = (selected) => {
  const voices = onlyLocal(speechSynthesis.getVoices());
  const options = voices.map(({ name, lang }) => ({ value: name, label: `${name}, ${lang}` }));
  fillSelect(voiceSelect, 'Automatic', options, selected);
};

const showShortcuts = async () => {
  const commands = (await chrome.commands.getAll()).filter(({ description }) => description);
  byId('shortcuts').replaceChildren(
    ...commands.flatMap(({ description, shortcut }) => {
      const term = document.createElement('dt');
      const definition = document.createElement('dd');
      term.textContent = description;
      definition.textContent = shortcut || 'Not set';
      return [term, definition];
    }),
  );
};

const checkServerUrl = () => {
  const isLocal = parseLocalServerUrl(serverUrlInput.value) !== null;
  serverUrlInput.setCustomValidity(isLocal ? '' : 'Enter an http address on this computer, such as http://localhost:1234');
  return isLocal;
};

serverUrlInput.addEventListener('input', checkServerUrl);
serverUrlInput.addEventListener('change', () => {
  if (checkServerUrl()) showModels(modelSelect.value);
});

byId('settings').addEventListener('submit', async (event) => {
  event.preventDefault();
  await saveSettings(readForm());
  announce('Settings saved.');
});

byId('test-voice').addEventListener('click', async () => {
  speaker.clear();
  try {
    await speaker.say('This is how pages will sound.', { language: voiceSelect.value ? '' : 'en' });
  } catch (error) {
    announce(errorMessage(errorCodeOf(error)));
  }
});

byId('open-text-window').addEventListener('click', () =>
  chrome.windows.create({ url: 'text-window.html', type: 'popup', width: 480, height: 640 }),
);

const settings = await loadSettings();
serverUrlInput.value = settings.serverUrl;
rateInput.value = settings.rate;
showVoices(settings.voiceName);
speechSynthesis.addEventListener('voiceschanged', () => showVoices(voiceSelect.value));
await Promise.all([showModels(settings.model), showShortcuts()]);
