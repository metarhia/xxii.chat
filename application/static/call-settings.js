import { t } from './locale.js';
import { userName } from './names.js';
import { readJson, writeJson } from './view.js';
import { flagOf } from './layout.js';
import { itemOfSettings } from './personal-local.js';

const SETTINGS_KEY = 'xxii:call-settings';
const TITLE_LIMIT = 48;
const NOISE_LEVELS = ['standard', 'strong'];
const TOAST_LIMIT = 8;
const TOAST_MERGE_MS = 3000;
const TOAST_SHOW_MS = 4000;

const DEFAULTS = {
  joinMicOff: false,
  joinCameraOff: false,
  mirror: true,
  noise: 'standard',
  pushToTalk: true,
  autoLower: true,
  title: '',
  recordingLayout: 'speakers',
  recordingAudio: 'all',
  recordingQuality: '1080p30',
  recordingCamera: true,
  recordingMic: true,
  recordingScreen: false,
  recordingScreenAudio: false,
};

const OPTIONS = {
  noise: NOISE_LEVELS,
  recordingLayout: ['speaker', 'speakers', 'grid', 'pinned'],
  recordingAudio: ['all', 'onScreen', 'duck', 'custom'],
  recordingQuality: ['720p30', '1080p30', '1080p60'],
};

const titleOf = (value) => {
  if (typeof value !== 'string') return '';
  const title = value.trim().slice(0, TITLE_LIMIT);
  return title.replace(/[\uD800-\uDBFF]$/u, '');
};

const validateSettings = (input) => {
  const source = input && typeof input === 'object' ? input : {};
  const settings = { ...DEFAULTS };
  for (const name in DEFAULTS) {
    const fallback = DEFAULTS[name];
    if (typeof fallback === 'boolean') {
      settings[name] = flagOf(source[name], fallback);
    } else if (name === 'title') {
      settings.title = titleOf(source.title);
    } else if (OPTIONS[name].includes(source[name])) {
      settings[name] = source[name];
    }
  }
  return settings;
};

const writeSettings = (storage, settings) =>
  Boolean(storage) &&
  writeJson(storage, SETTINGS_KEY, validateSettings(settings));

const readSettings = (storage) => {
  if (!storage) return { ...DEFAULTS };
  try {
    const saved = readJson(storage, SETTINGS_KEY);
    if (saved && typeof saved === 'object') return validateSettings(saved);
    return { ...DEFAULTS };
  } catch {
    return { ...DEFAULTS };
  }
};

const backendOf = (storage) => ({
  items: () => [itemOfSettings('call-settings', readSettings(storage))],
  act: (id, action, ops) => {
    const merged = { ...readSettings(storage) };
    for (const { fields } of ops) Object.assign(merged, fields);
    writeSettings(storage, merged);
  },
});

const listText = (names) => {
  if (names.length === 1) return names[0];
  if (names.length === 2) {
    return t('call.names.two', { first: names[0], second: names[1] });
  }
  const count = names.length - 1;
  return t('call.names.more', { first: names[0], count });
};

const createToast = () => ({ joined: [], left: [], at: -Infinity });

const addToast = (toast, event, now) => {
  const fresh = now - toast.at >= TOAST_MERGE_MS;
  const base = fresh ? createToast() : toast;
  const name = userName(event.nick) || t('call.guest');
  const joined = base.joined.slice();
  const left = base.left.slice();
  if (event.kind === 'join') joined.push(name);
  if (event.kind === 'leave') left.push(name);
  return { joined, left, at: now };
};

const toastText = (toast) => {
  const parts = [];
  if (toast.joined.length > 0) {
    parts.push(t('call.toast.joined', { names: listText(toast.joined) }));
  }
  if (toast.left.length > 0) {
    parts.push(t('call.toast.left', { names: listText(toast.left) }));
  }
  return parts.join(' · ');
};

const showsToast = (count) => count <= TOAST_LIMIT;

export { SETTINGS_KEY, OPTIONS, DEFAULTS };
export { TOAST_SHOW_MS };
export { validateSettings, readSettings, writeSettings };
export { backendOf };
export { createToast, addToast, toastText, showsToast };
export { TITLE_LIMIT, titleOf };
