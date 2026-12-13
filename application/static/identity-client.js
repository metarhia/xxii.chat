import { preferences, refreshLocalPreferences } from './preferences.js';

const HINT_KEY = 'xxii:device';
const RESET_CONFIRM = 'reset-identity';

const read = (storage, key) => {
  try {
    return storage?.getItem(key) ?? '';
  } catch {
    return '';
  }
};

const write = (storage, key, value) => {
  try {
    storage?.setItem(key, value);
  } catch {
    return undefined;
  }
};

const hintStatus = (storage, deviceId) => {
  const hint = read(storage, HINT_KEY);
  if (hint === deviceId) return 'same';
  if (hint === '') return 'new';
  return 'changed';
};

const createIdentityClient = ({ api, storage = preferences }) => {
  const sync = async () => {
    const identity = await api.identity();
    if (identity === null) return { hint: 'none', identity: null };
    const hint = hintStatus(storage, identity.deviceId);
    if (hint === 'new') write(storage, HINT_KEY, identity.deviceId);
    return { hint, identity };
  };

  const acceptDevice = (deviceId) => write(storage, HINT_KEY, deviceId);

  const reset = async () => {
    const state = await api.reset({ confirm: RESET_CONFIRM });
    const identity = await api.identity();
    if (storage === preferences) await refreshLocalPreferences();
    if (identity) acceptDevice(identity.deviceId);
    return { state, identity };
  };

  return {
    state: () => api.state(),
    ready: () => api.ready(),
    capabilities: () => api.capabilities(),
    membership: () => api.membership(),
    credential: () => api.credential(),
    sign: (args) => api.sign(args),
    identity: () => api.identity(),
    sync,
    reset,
    acceptDevice,
  };
};

export { HINT_KEY, hintStatus, createIdentityClient };
