import { DEVICE, isDraftSeed, isVersion } from './drafts-merge.js';
import { isRandomId } from './ids.js';
import { isHashObject } from './metautil.js';
import { isCount } from './canonical.js';

const SCOPES = ['portable', 'device', 'secret', 'never'];
const MAX_TARGET = 128;
const MAX_CHAT_ID = 129;
const MAX_KEY = 256;
const MAX_COUNTER = 2 ** 31;

const bool = (fallback) => ({ type: 'bool', default: fallback });
const option = (options, fallback) => ({
  type: 'enum',
  options,
  default: fallback,
});
const int = (min, max, fallback) => ({
  type: 'int',
  min,
  max,
  default: fallback,
});
const text = (max, fallback = '') => ({ type: 'text', max, default: fallback });

const LANGUAGE = /^([A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*)?$/;
const language = () => ({ ...text(35), pattern: LANGUAGE });

const checkField = (spec, value) => {
  const { type } = spec;
  if (type === 'bool') return typeof value === 'boolean';
  if (type === 'enum') return spec.options.includes(value);
  if (type === 'avatar') return value === '' || isRandomId(value);
  if (type === 'int') {
    return (
      Number.isSafeInteger(value) && value >= spec.min && value <= spec.max
    );
  }
  const isText = typeof value === 'string' && value.length <= spec.max;
  return isText && (spec.pattern === undefined || spec.pattern.test(value));
};

const APP_SETTINGS = {
  theme: option(['system', 'dark', 'light'], 'dark'),
  textSize: option(['s', 'm', 'l', 'xl'], 'm'),
  density: option(['comfortable', 'compact'], 'comfortable'),
  ring: bool(true),
  ringVolume: int(0, 100, 50),
  notifyCalls: bool(true),
  notifyDirect: bool(false),
  notifyReplies: bool(false),
  notifyText: bool(true),
  callToasts: bool(true),
  speechLanguage: language(),
  dictationLanguage: language(),
};

const CALL_SETTINGS = {
  joinMicOff: bool(false),
  joinCameraOff: bool(false),
  mirror: bool(true),
  noise: option(['standard', 'strong'], 'standard'),
  pushToTalk: bool(true),
  autoLower: bool(true),
  title: text(48),
  recordingLayout: option(
    ['speaker', 'speakers', 'grid', 'pinned'],
    'speakers',
  ),
  recordingAudio: option(['all', 'onScreen', 'duck', 'custom'], 'all'),
  recordingQuality: option(['720p30', '1080p30', '1080p60'], '1080p30'),
  recordingCamera: bool(true),
  recordingMic: bool(true),
  recordingScreen: bool(false),
  recordingScreenAudio: bool(false),
};

const ITEM = { on: bool(false), key: text(MAX_KEY) };

const category = (id, rest) => ({
  id,
  entity: id,
  scope: 'portable',
  reset: { synced: 'none' },
  ...rest,
});

const CATEGORIES = [
  category('profile', {
    merge: 'fields',
    fields: { nick: text(64), avatar: { type: 'avatar', default: '' } },
  }),
  category('app-settings', {
    merge: 'fields',
    fields: APP_SETTINGS,
    reset: { synced: 'defaults' },
  }),
  category('call-settings', {
    merge: 'fields',
    fields: CALL_SETTINGS,
    reset: { synced: 'defaults' },
  }),
  category('contact-volume', {
    merge: 'fields',
    fields: { value: int(0, 200, 100) },
    reset: { synced: 'tombstone' },
  }),
  category('contacts', {
    merge: 'set',
    fields: { ...ITEM, name: text(64), at: int(0, 2 ** 53, 0) },
  }),
  category('device-labels', {
    merge: 'set',
    fields: { ...ITEM, name: text(64) },
  }),
  category('admin-transfers', {
    merge: 'set',
    fields: { ...ITEM, offer: text(1024), accept: text(256) },
  }),
  category('checkpoint-sets', {
    merge: 'set',
    fields: {
      ...ITEM,
      event: text(64),
      part: int(0, 1023, 0),
      leaves: text(40000),
    },
  }),
  category('leave-requests', {
    merge: 'set',
    fields: { ...ITEM, request: text(2048) },
  }),
  category('subscriptions', {
    merge: 'set',
    fields: { ...ITEM, name: text(128), at: int(0, 2 ** 53, 0) },
  }),
  category('saved-messages', {
    merge: 'set',
    fields: {
      ...ITEM,
      chat: text(MAX_CHAT_ID),
      id: text(128),
      nick: text(64),
      text: text(4096),
      at: int(0, 2 ** 53, 0),
    },
    reset: { synced: 'tombstone' },
  }),
  category('followed-threads', {
    merge: 'set',
    fields: { ...ITEM, at: int(0, 2 ** 53, 0) },
  }),
  category('blocked-contacts', {
    merge: 'block',
  }),
  category('hidden', {
    merge: 'set',
    fields: {
      ...ITEM,
      kind: option(['chats', 'feeds', 'contacts'], 'chats'),
      id: text(MAX_CHAT_ID),
      at: int(0, 2 ** 53, 0),
    },
  }),
  category('sidebar-pins', {
    merge: 'pins',
  }),
  category('video-playlists', {
    merge: 'playlist',
  }),
  category('playlist-items', { merge: 'playlist-item' }),
  category('video-history', {
    merge: 'progress',
    reset: { synced: 'tombstone' },
  }),
  category('read-marks', { merge: 'read' }),
  category('drafts', {
    merge: 'draft',
  }),
];

const storage = (kind, name, categoryId, scope, isPrefix = false) => ({
  kind,
  name,
  category: categoryId,
  scope,
  isPrefix,
});

const STORAGE = [
  storage('replica', 'xxii:since', 'device-state', 'device'),
  storage('sessionStorage', 'xxii:chat:', 'tab-state', 'device', true),
  storage('replica', 'xxii:drafts:', 'drafts', 'device', true),
  storage('replica', 'xxii:mention-drafts:', 'drafts', 'device', true),
  storage('replica', 'xxii:sidebar', 'device-state', 'device'),
  storage(
    'private',
    'xxii:published-recordings:',
    'published-recordings',
    'secret',
    true,
  ),
  storage('private', 'xxii:video-share:', 'device-state', 'secret', true),
  storage('replica', 'xxii:settings', 'app-settings', 'device'),
  storage('replica', 'xxii:call-settings', 'call-settings', 'device'),
  storage('replica', 'xxii:devices', 'capture-devices', 'device'),
  storage('replica', 'xxii:device', 'device-state', 'device'),
  storage('private', 'xxii:ice', 'turn-servers', 'secret'),
  storage('private', 'xxii:destinations', 'streaming-destinations', 'secret'),
  storage('replica', 'xxii:call-volume:', 'contact-volume', 'device', true),
  storage('replica', 'xxii:speech-language:', 'device-state', 'device', true),
  storage('replica', 'xxii:conflicts:', 'device-state', 'device', true),
  storage('replica', 'xxii:storage-persist', 'device-state', 'device'),
  storage('replica', 'xxii:devices-seen', 'device-state', 'device'),
  storage('private', 'xxii:contact-trust:', 'contact-trust', 'secret', true),
  storage('sessionStorage', 'xxii:tab', 'tab-state', 'device'),
  storage('sessionStorage', 'xxii:starting', 'tab-state', 'device'),
  storage(
    'sessionStorage',
    'xxii:restart-attempt:',
    'tab-state',
    'device',
    true,
  ),
  storage('opfs', 'identity', 'identity-keys', 'never'),
  storage('opfs', 'membership', 'membership', 'never'),
  storage('opfs', 'protected', 'protected-log', 'device'),
  storage('opfs', 'personal', 'personal-replica', 'device'),
  storage('opfs', 'chat', 'public-replica', 'device'),
  storage('opfs', 'dm', 'direct-replicas', 'device'),
  storage('opfs', 'files', 'file-cache', 'device'),
  storage('opfs', 'recordings', 'recordings', 'device'),
  storage('replica', 'local:studio:', 'studio-assets', 'device', true),
  storage('opfs', 'shared-videos', 'video-cache', 'device'),
  storage('opfs', 'pairing', 'pairing-journal', 'device'),
];

const byId = new Map(CATEGORIES.map((one) => [one.id, one]));
const byEntity = new Map(
  CATEGORIES.filter((one) => one.entity !== '').map((one) => [one.entity, one]),
);

const categoryOf = (id) => byId.get(id) ?? null;

const classify = (kind, name) => {
  for (const entry of STORAGE) {
    if (entry.kind !== kind) continue;
    const isSame = entry.isPrefix
      ? name.startsWith(entry.name)
      : entry.name === name;
    if (isSame) return entry;
  }
  const isOwn = kind !== 'opfs' && name.startsWith('xxii:');
  const unknown = isOwn || kind === 'opfs';
  return unknown ? storage(kind, name, 'unclassified', 'device') : null;
};

const portableFields = (id) => {
  const fields = categoryOf(id)?.fields ?? {};
  return Object.keys(fields);
};

const defaultsOf = (id) => {
  const fields = categoryOf(id)?.fields ?? {};
  const result = {};
  for (const name of Object.keys(fields)) result[name] = fields[name].default;
  return result;
};

const isSafeName = (value, max) =>
  typeof value === 'string' && value.length > 0 && value.length <= max;

const deviceOf = (name, prefix) => {
  if (!name.startsWith(prefix)) return '';
  const device = name.slice(prefix.length);
  return DEVICE.test(device) ? device : '';
};

const isPosition = (value) => Number.isFinite(value) && Math.abs(value) <= 1e12;

const isVideo = (value) =>
  isHashObject(value) &&
  typeof value.room === 'string' &&
  value.room.length <= MAX_CHAT_ID &&
  typeof value.id === 'string' &&
  value.id.length <= 128 &&
  typeof value.name === 'string' &&
  value.name.length <= 200;

const isProgress = (value) =>
  isVideo(value) &&
  Number.isFinite(value.time) &&
  value.time >= 0 &&
  isCount(value.at) &&
  typeof value.gone === 'boolean';

const isMark = (value) =>
  isHashObject(value) && isCount(value.t) && isCount(value.at);

const isSeenMap = (value) =>
  isHashObject(value) &&
  Object.keys(value).length <= 64 &&
  Object.keys(value).every((name) => DEVICE.test(name) && isCount(value[name]));

const specOk = (spec, name, value) =>
  Object.hasOwn(spec, name) && checkField(spec[name], value);

const checkers = {
  fields: (one, name, value) => specOk(one.fields, name, value),
  set: (one, name, value) => specOk(one.fields, name, value),
  block: (one, name, value) => {
    if (name === 'key') return isSafeName(value, MAX_KEY);
    if (deviceOf(name, 'b-') !== '') {
      return isCount(value) && value <= MAX_COUNTER;
    }
    return deviceOf(name, 'u-') !== '' && isSeenMap(value);
  },
  pins: (one, name, value) => {
    if (name === 'on') return typeof value === 'boolean';
    if (name === 'key') return isSafeName(value, MAX_KEY);
    return name === 'order' && isPosition(value);
  },
  playlist: (one, name, value) => {
    if (name === 'on') return typeof value === 'boolean';
    if (name === 'name') return isSafeName(value, 70);
    if (name === 'at') return isCount(value);
    return name === 'key' && isSafeName(value, MAX_KEY);
  },
  'playlist-item': (one, name, value) => {
    if (name === 'on') return typeof value === 'boolean';
    if (name === 'key') return isSafeName(value, MAX_KEY);
    if (name === 'list') return isSafeName(value, 64);
    if (name === 'vid') return isSafeName(value, 128);
    if (name === 'video') return isVideo(value);
    return name === 'pos' && isPosition(value);
  },
  progress: (one, name, value) => name === 'p' && isProgress(value),
  read: (one, name, value) => {
    if (name === 'key') return isSafeName(value, MAX_KEY);
    return deviceOf(name, 'w-') !== '' && isMark(value);
  },
  draft: (one, name, value) => {
    if (name === 'key') return isSafeName(value, MAX_KEY);
    if (name === 'seed') return isDraftSeed(value);
    return deviceOf(name, 'd-') !== '' && isVersion(value);
  },
};

const checkValue = (id, name, value) => {
  const one = categoryOf(id);
  if (one === null || one.scope !== 'portable') return false;
  const check = checkers[one.merge];
  return check !== undefined && check(one, name, value);
};

const validateDelta = ({ delta }) => {
  const one = byEntity.get(delta.entity);
  if (one === undefined) return 'entity';
  const { target, data } = delta;
  const isTarget =
    target.startsWith(`${one.entity}:`) && target.length <= MAX_TARGET;
  if (!isTarget) return 'target';
  for (const name of Object.keys(data)) {
    const register = data[name]?.$lww;
    if (register === undefined) return 'field';
    if (!checkValue(one.id, name, register.value)) return `field/${name}`;
  }
  return true;
};

export { SCOPES, MAX_TARGET, MAX_KEY, CATEGORIES, STORAGE };
export { categoryOf, classify, portableFields, defaultsOf, checkField };
export { checkValue, validateDelta };
