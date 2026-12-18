import { SETTINGS_KEY } from './app-settings.js';
import { SETTINGS_KEY as CALL_KEY } from './call-settings.js';
import { DEVICES_KEY } from './media.js';
import { ICE_KEY } from './ice.js';
import { VOLUME_KEY } from './call-volume.js';
import { SPEECH_LANGUAGE_PREFIX } from './speech.js';
import { preferenceEntries } from './preferences.js';

const NAMES = [SETTINGS_KEY, CALL_KEY, DEVICES_KEY, ICE_KEY];

const isResettable = (key) =>
  NAMES.includes(key) ||
  key.startsWith(VOLUME_KEY) ||
  key.startsWith(SPEECH_LANGUAGE_PREFIX);

const resetSettings = async (storage, resetShared) => {
  const removed = new Map();
  try {
    for (const [key, value] of preferenceEntries(storage, '')) {
      if (!isResettable(key) || storage.getItem(key) !== value) continue;
      await storage.removeItem(key);
      removed.set(key, value);
    }
    await resetShared?.();
  } catch (error) {
    for (const [key, value] of removed) {
      if (storage.getItem(key) === null) await storage.setItem(key, value);
    }
    throw error;
  }
  return [...removed.keys()];
};

const PERSONAL_IDS = ['app-settings', 'call-settings', 'contact-volume'];

const resetPersonal = async (hub, scope) => {
  if (hub?.enabled() !== true) return;
  const kind = scope === 'all' ? 'synced' : 'local';
  await hub.personal.reset(PERSONAL_IDS, kind);
};

export { isResettable, resetSettings, resetPersonal };
