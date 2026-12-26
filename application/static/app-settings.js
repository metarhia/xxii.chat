import { readJson, writeJson } from './view.js';
import { validLanguage } from './speech.js';
import { flagOf, countOf } from './layout.js';
import { itemOfSettings } from './personal-local.js';
import { LANGUAGES } from './locale.js';

const SETTINGS_KEY = 'xxii:settings';
const VOLUME_MAX = 100;

const DEFAULTS = {
  theme: 'dark',
  textSize: 'm',
  density: 'comfortable',
  ring: true,
  ringVolume: 50,
  notifyCalls: true,
  notifyDirect: false,
  notifyReplies: false,
  notifyText: true,
  callToasts: true,
  speechLanguage: '',
  dictationLanguage: '',
  language: 'system',
};

const OPTIONS = {
  theme: ['system', 'dark', 'light'],
  textSize: ['s', 'm', 'l', 'xl'],
  density: ['comfortable', 'compact'],
  language: ['system', ...LANGUAGES],
};

const volumeOf = (value, fallback) => countOf(value, 0, VOLUME_MAX, fallback);

const ringGainOf = (volume) => volumeOf(volume, DEFAULTS.ringVolume) / 1000;

const speechLanguageOf = (value) =>
  typeof value === 'string' ? validLanguage(value) : '';

const validate = (input) => {
  const source = input && typeof input === 'object' ? input : {};
  const settings = { ...DEFAULTS };
  for (const name in DEFAULTS) {
    const fallback = DEFAULTS[name];
    if (typeof fallback === 'boolean') {
      settings[name] = flagOf(source[name], fallback);
    } else if (name === 'ringVolume') {
      settings.ringVolume = volumeOf(source.ringVolume, fallback);
    } else if (name === 'speechLanguage' || name === 'dictationLanguage') {
      settings[name] = speechLanguageOf(source[name]);
    } else if (OPTIONS[name].includes(source[name])) {
      settings[name] = source[name];
    }
  }
  return settings;
};

const write = (storage, settings) =>
  Boolean(storage) && writeJson(storage, SETTINGS_KEY, validate(settings));

const read = (storage) => {
  if (!storage) return { ...DEFAULTS };
  try {
    return validate(readJson(storage, SETTINGS_KEY));
  } catch {
    return { ...DEFAULTS };
  }
};

const backendOf = (storage) => ({
  items: () => [itemOfSettings('app-settings', read(storage))],
  act: (id, action, ops) => {
    const merged = { ...read(storage) };
    for (const { fields } of ops) Object.assign(merged, fields);
    write(storage, merged);
  },
});

export { SETTINGS_KEY, DEFAULTS, OPTIONS };
export { validate, read, write, ringGainOf, backendOf };
