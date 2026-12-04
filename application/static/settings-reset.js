import { SETTINGS_KEY } from './app-settings.js';
import { SETTINGS_KEY as CALL_KEY } from './call-settings.js';
import { DEVICES_KEY } from './media.js';
import { ICE_KEY } from './ice.js';
import { VOLUME_KEY } from './call-volume.js';
import { SPEECH_LANGUAGE_PREFIX } from './speech.js';

const NAMES = [SETTINGS_KEY, CALL_KEY, DEVICES_KEY, ICE_KEY];

const isResettable = (key) =>
  NAMES.includes(key) ||
  key.startsWith(VOLUME_KEY) ||
  key.startsWith(SPEECH_LANGUAGE_PREFIX);

const keysOf = (storage) => {
  if (typeof storage.entries === 'function') {
    return [...storage.entries()].map(([key]) => key);
  }
  const keys = [];
  for (let index = 0; index < storage.length; index++) {
    keys.push(storage.key(index));
  }
  return keys;
};

const resetSettings = (storage) => {
  const keys = keysOf(storage).filter(isResettable);
  for (const key of keys) storage.removeItem(key);
  return keys;
};

const PERSONAL_IDS = ['app-settings', 'call-settings', 'contact-volume'];

const resetPersonal = async (hub, scope) => {
  const failed = [];
  if (hub?.enabled() !== true) return failed;
  const kind = scope === 'all' ? 'synced' : 'local';
  for (const id of PERSONAL_IDS) {
    try {
      await hub.personal.reset(id, kind);
    } catch (error) {
      failed.push({ id, code: error?.code ?? error?.message });
    }
  }
  return failed;
};

export { PERSONAL_IDS, isResettable, resetSettings, resetPersonal };
