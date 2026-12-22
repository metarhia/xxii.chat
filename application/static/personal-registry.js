import { isConversationId, isHex64, isRandomId } from './ids.js';
import { isHashObject } from './metautil.js';
import { isB64u, isCount } from './canonical.js';
import { LANGUAGES } from './locale.js';

const MAX_TARGET = 128;
const MAX_CHAT_ID = 129;
const MAX_KEY = 256;
const MAX_COUNTER = 2 ** 31;
const NEWEST_SPAN = 2 ** 53;
const MAX_DRAFT = 20000;
const MAX_MENTIONS = 64;
const MAX_DRAFT_FILES = 16;
const MAX_NAME = 256;
const DEVICE = /^[A-Za-z0-9_-]{1,64}$/;
const WATCH_HREF = /^\/watch\.html[?#][\x21-\x7e]{1,1000}$/;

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
const GROUP_SCOPE = /^chat:(ordinary|closed):/;
const language = () => ({ ...text(35), pattern: LANGUAGE });

const MEDIA_NAMES = ['name', 'mime', 'size', 'width', 'height', 'duration'];
const FILE_NAMES = new Set([...MEDIA_NAMES, 'blob', 'key', 'details']);
const OUTGOING_NAMES = new Set([...MEDIA_NAMES, 'local']);
const FILE_KEY_BYTES = 32;

const FILE_TYPES = ['file', 'avatar'];

const isMedia = (value, names) =>
  isHashObject(value) &&
  Object.keys(value).every((name) => names.has(name)) &&
  typeof value.name === 'string' &&
  value.name.length <= 255 &&
  typeof value.mime === 'string' &&
  value.mime.length <= 255 &&
  isCount(value.size) &&
  ['width', 'height', 'duration'].every(
    (name) => value[name] === undefined || isCount(value[name]),
  );

const isFileItem = (value) =>
  isMedia(value, FILE_NAMES) &&
  isHex64(value.blob) &&
  isB64u(value.key, FILE_KEY_BYTES) &&
  (value.details === '' || isHex64(value.details));

const checkField = (spec, value) => {
  const { type } = spec;
  if (type === 'bool') return typeof value === 'boolean';
  if (type === 'enum') return spec.options.includes(value);
  if (type === 'avatar') return value === '' || isFileItem(value);
  if (type === 'file') return isFileItem(value);
  if (type === 'check') return spec.check(value);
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
  language: option(['system', ...LANGUAGES], 'system'),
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

const atOf = (value) => value?.at;

const isToken = (value) => isB64u(value, 32);

const watchedAt = (value) => value?.p?.at;

const category = (id, rest) => ({
  id,
  entity: id,
  scope: 'portable',
  reset: { synced: 'none' },
  ...rest,
});

const check = (test) => ({ type: 'check', check: test });

const isShortText = (value, max) =>
  typeof value === 'string' && value.length <= max;

const isMention = (item) =>
  Array.isArray(item) &&
  item.length === 2 &&
  isShortText(item[0], MAX_TARGET) &&
  isShortText(item[1], MAX_NAME);

const isMentions = (value) =>
  Array.isArray(value) &&
  value.length <= MAX_MENTIONS &&
  value.every(isMention);

// Files a draft names on the device, not sent yet
const isDraftFile = (item) =>
  isHashObject(item) &&
  Object.keys(item).every((name) => name === 'id' || name === 'name') &&
  isShortText(item.id, MAX_TARGET) &&
  isShortText(item.name ?? '', MAX_NAME);

const isDraftFiles = (value) =>
  Array.isArray(value) &&
  value.length <= MAX_DRAFT_FILES &&
  value.every(isDraftFile);

const isGroupScope = (value) =>
  typeof value === 'string' &&
  GROUP_SCOPE.test(value) &&
  isRandomId(value.slice(value.lastIndexOf(':') + 1));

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
    newest: atOf,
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
    newest: atOf,
    fields: { ...ITEM, at: int(0, 2 ** 53, 0) },
  }),
  category('blocked-contacts', {
    merge: 'block',
  }),
  category('accepted-groups', {
    merge: 'set',
    fields: {
      on: bool(false),
      key: check(isGroupScope),
      since: int(1, Number.MAX_SAFE_INTEGER, 1),
    },
  }),
  category('direct-pairs', {
    merge: 'set',
    fields: {
      on: bool(false),
      key: check(isConversationId),
      request: check(isHex64),
      accept: check(isHex64),
      policy: check((value) => value === '' || isHex64(value)),
    },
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
    newest: watchedAt,
    reset: { synced: 'tombstone' },
  }),
  category('drafts', {
    merge: 'draft',
    fields: {
      text: text(MAX_DRAFT),
      mentions: check(isMentions),
      files: check(isDraftFiles),
      seen: int(0, NEWEST_SPAN, 0),
    },
  }),
  category('shared', {
    merge: 'set',
    newest: atOf,
    fields: {
      ...ITEM,
      token: check(isToken),
      file: { type: 'file' },
      at: int(0, 2 ** 53, 0),
    },
  }),
  category('recordings', {
    merge: 'fields',
    newest: atOf,
    fields: {
      name: text(160),
      kind: option(['recording', 'video'], 'recording'),
      file: { type: 'file' },
      duration: int(0, 2 ** 31, 0),
      at: int(0, 2 ** 53, 0),
    },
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
  storage('replica', 'xxii:language', 'device-state', 'device'),
  storage(
    'private',
    'xxii:published-recordings:',
    'published-recordings',
    'secret',
    true,
  ),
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
  storage('opfs', 'files', 'file-cache', 'device'),
  storage('opfs', 'recordings', 'recordings', 'device'),
  storage('replica', 'local:studio:', 'studio-assets', 'device', true),
  storage('opfs', 'pairing', 'pairing-journal', 'device'),
];

const byId = new Map(CATEGORIES.map((one) => [one.id, one]));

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
  isHex64(value.vid) &&
  typeof value.href === 'string' &&
  WATCH_HREF.test(value.href) &&
  typeof value.name === 'string' &&
  value.name.length <= 200 &&
  (!Object.hasOwn(value, 'duration') ||
    (Number.isFinite(value.duration) && value.duration > 0));

const isProgress = (value) =>
  isVideo(value) &&
  Number.isFinite(value.time) &&
  value.time >= 0 &&
  isCount(value.at) &&
  typeof value.gone === 'boolean';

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
  draft: (one, name, value) => {
    if (name === 'key') return isSafeName(value, MAX_KEY);
    return specOk(one.fields, name, value);
  },
};

const checkStored = (id, name, value) => {
  const one = categoryOf(id);
  const check = checkers[one?.merge];
  return check !== undefined && check(one, name, value);
};

const isOutgoingFile = (value) =>
  isMedia(value, OUTGOING_NAMES) && isRandomId(value.local);

const isFileField = (id, name) =>
  FILE_TYPES.includes(categoryOf(id)?.fields?.[name]?.type);

const checkValue = (id, name, value) => {
  if (categoryOf(id)?.scope !== 'portable') return false;
  if (checkStored(id, name, value)) return true;
  return isFileField(id, name) && isOutgoingFile(value);
};

const isPaged = (id) => categoryOf(id)?.newest !== undefined;

const newestOf = (entity, id, value) => {
  const at = categoryOf(entity).newest(value);
  const time = Number.isSafeInteger(at) && at > 0 ? at : 0;
  const rank = NEWEST_SPAN - Math.min(time, NEWEST_SPAN);
  return `${String(rank).padStart(16, '0')}:${id}`;
};

// The file items a record of the collection names
const filesOf = (id, value) => {
  const fields = categoryOf(id)?.fields ?? {};
  const files = [];
  for (const name of Object.keys(fields)) {
    const isFile = FILE_TYPES.includes(fields[name].type);
    if (isFile && isFileItem(value?.[name])) files.push(value[name]);
  }
  return files;
};

const blobsOf = (id, value) => {
  const blobs = new Set();
  for (const file of filesOf(id, value)) {
    blobs.add(file.blob);
    if (file.details !== '') blobs.add(file.details);
  }
  return [...blobs].sort();
};

export { MAX_TARGET, CATEGORIES, categoryOf, classify, portableFields };
export { defaultsOf, isFileItem, isOutgoingFile, checkStored, checkValue };
export { blobsOf, filesOf, isFileField, isPaged, newestOf };
