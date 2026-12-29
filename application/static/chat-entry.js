import {
  fail,
  b64u,
  unb64u,
  hex,
  isB64u,
  isHex,
  isPlainObject,
  hasExactKeys,
  isCount,
  canonical,
  canonicalText,
  parseCanonical,
  prefix,
  concat,
  utf8,
} from './canonical.js';
import { randomBytes, sha256, hkdf, aesSeal, aesOpen } from './suite.js';
import { hashBody } from './suite.js';
import { sha256Hex } from './hash.js';
import {
  isConversationId,
  isDeviceId,
  isRandomId,
  isUserId,
  peersOf,
  randomId,
} from './ids.js';
import { signOperation, verifySignature } from './operation-auth.js';
import { deviceOf, isFullAt } from './account-list.js';
import { readKeysBody } from './list-keys.js';

const LIST_VERSION = 3;
const ENTRY_MAX_BYTES = 262144;
const BATCH_BYTES = 524288;
const HEADER_MAX_BYTES = 8192;
const BODY_MAX_BYTES = 196608;
const TAG_BYTES = 16;
const SALT_BYTES = 16;
const COMMIT_BYTES = 32;
const FILE_KEY_BYTES = 32;
const MAX_BLOBS = 64;
const MAX_PARTS = 65536;
const MAX_FILES = 64;
const MAX_MENTIONS = 128;
const MAX_REACTIONS = 32;
const MAX_CHOICES = 128;
const MAX_MEMBERS = 256;
const MESSAGE_LENGTH = 4096;
const POST_LENGTH = 65536;
const QUOTE_LENGTH = 300;
const NAME_LENGTH = 255;
const CALL_LENGTH = 128;

const MODES = ['open', 'ordinary', 'closed'];
const WRITERS = ['all', 'leaders'];
const ID_BYTES = 16;
const FOUNDING_MAX_BYTES = 1024;
const ROLES = ['owner', 'admin', 'member', 'reader'];
const TIMELINE = ['message'];
const SHOWN = ['message', 'call', 'recording'];
const CHANGES = ['edit', 'delete', 'restore', 'react', 'vote', 'pin', 'unpin'];
const CARDS = ['call', 'recording', 'end'];
const CLEAR = ['keys', 'members'];
const TYPES = [...TIMELINE, ...CHANGES, ...CARDS, ...CLEAR, 'about', 'profile'];
const KINDS = {
  chat: ['message', ...CHANGES, ...CARDS, ...CLEAR, 'about', 'profile'],
  comments: ['message', ...CHANGES, 'profile'],
  direct: ['message', ...CHANGES, ...CARDS, 'keys', 'profile'],
};
const SHOWN_TYPES = {
  chat: ['message', ...CHANGES, ...CARDS, 'members', 'about', 'profile'],
  group: ['message', ...CHANGES, ...CARDS, ...CLEAR, 'about', 'profile'],
  feed: ['message', ...CHANGES, ...CARDS, 'members', 'about', 'profile'],
  direct: ['message', ...CHANGES, ...CARDS, 'keys', 'profile'],
  comments: ['message', ...CHANGES, 'profile'],
};
const SHOWN_KINDS = { direct: 'direct', comments: 'comments' };
const TARGETS = {
  edit: TIMELINE,
  delete: [...SHOWN, 'profile'],
  restore: [...SHOWN, 'profile'],
  react: TIMELINE,
  vote: TIMELINE,
  pin: TIMELINE,
  unpin: TIMELINE,
  end: ['call', 'recording'],
};
const LIST_HEADER_NAMES = [
  'v',
  'scope',
  'userId',
  'deviceId',
  'opId',
  'type',
  'target',
  'seen',
  'blobs',
  'parts',
  'key',
  'salt',
  'record',
];
const RECORD_FIELDS = ['seq', 'hash'];
const RECORD_HASH_BYTES = 32;
const STORED_NAMES = ['op', 'shown'];

const CHAT = /^chat:(open|ordinary|closed):([\w-]{22})$/;
const THREAD = /^chat:(open|ordinary):([\w-]{22})\/([\w-]{22})$/;
const DIRECT = /^direct:([0-9a-f]{64}_[0-9a-f]{64})$/;
const DIGEST = /^[0-9a-f]{64}$/;
const WAVEFORM = /^[0-9a-f]{0,48}$/;
const REACTION = /^[a-z][a-z0-9]{0,15}$/;
const MENTION_TAG = /^[@#][\p{L}\p{M}\p{N}_-]{1,100}$/u;
const MENTION_PEER = /^[a-z0-9-]{1,64}$/i;

const has = (object, name) => Object.hasOwn(object, name);

const isText = (max) => (value) =>
  typeof value === 'string' && value.length <= max;

const isMatch = (pattern) => (value) =>
  typeof value === 'string' && pattern.test(value);

const isOneOf = (list) => (value) => list.includes(value);

const itself = (value) => value;

const isAscending = (list, keyOf) =>
  list.every((item, i) => i === 0 || keyOf(list[i - 1]) < keyOf(item));

const isListOf = (check, max, keyOf) => (value) =>
  Array.isArray(value) &&
  value.length <= max &&
  value.every(check) &&
  (keyOf === undefined || isAscending(value, keyOf));

const isShape = (required, optional = {}) => {
  const checks = new Map([
    ...Object.entries(required),
    ...Object.entries(optional),
  ]);
  const names = Object.keys(required);
  return (value) => {
    if (!isPlainObject(value)) return false;
    if (!names.every((name) => has(value, name))) return false;
    for (const [name, item] of Object.entries(value)) {
      const check = checks.get(name);
      if (check === undefined || !check(item)) return false;
    }
    return true;
  };
};

const listedOf = (scope) => {
  const listed = CHAT.exec(scope);
  if (listed !== null && isRandomId(listed[2])) {
    return { scope, kind: 'chat', mode: listed[1], id: listed[2], post: '' };
  }
  const thread = THREAD.exec(scope);
  const isThread =
    thread !== null && isRandomId(thread[2]) && isRandomId(thread[3]);
  if (!isThread) return null;
  const mode = thread[1];
  return { scope, kind: 'comments', mode, id: thread[2], post: thread[3] };
};

const chatOf = (scope) => {
  if (typeof scope !== 'string') return fail('entry/chat');
  const listed = listedOf(scope);
  if (listed !== null) return listed;
  const direct = DIRECT.exec(scope);
  if (direct !== null && isConversationId(direct[1])) {
    return { scope, kind: 'direct', mode: 'closed', id: direct[1], post: '' };
  }
  return fail('entry/chat');
};

const isChat = (scope) => {
  try {
    chatOf(scope);
    return true;
  } catch {
    return false;
  }
};

const isListed = (scope) => isChat(scope) && chatOf(scope).kind === 'chat';

const isRostered = (scope) => isListed(scope) && chatOf(scope).mode !== 'open';

const isMention = (pair) =>
  Array.isArray(pair) &&
  pair.length === 2 &&
  isMatch(MENTION_TAG)(pair[0]) &&
  isMatch(MENTION_PEER)(pair[1]);

const isOpId = isRandomId;
const isDigest = isMatch(DIGEST);
const isNick = isText(MESSAGE_LENGTH);
const isCallNames = (value) => {
  if (!Array.isArray(value)) return false;
  let length = 0;
  for (const name of value) {
    if (!isNick(name) || !name) return false;
    length += name.length;
    if (length > MESSAGE_LENGTH) return false;
  }
  return true;
};
const isTitle = isText(MESSAGE_LENGTH);
const isName = (value) => isText(NAME_LENGTH)(value) && value.length > 0;
const isMentions = isListOf(isMention, MAX_MENTIONS, (pair) => pair[0]);

const isFileKey = (value) => value === '' || isB64u(value, FILE_KEY_BYTES);
const isDetails = (value) => value === '' || isDigest(value);

const FILE = isShape(
  {
    blob: isDigest,
    key: isFileKey,
    details: isDetails,
    name: isText(NAME_LENGTH),
    mime: isText(NAME_LENGTH),
    size: isCount,
  },
  {
    width: isCount,
    height: isCount,
    duration: isCount,
    presentation: isOneOf(['circle', 'voice']),
    waveform: isMatch(WAVEFORM),
  },
);

const ATTACHED = {
  mentions: isMentions,
  files: isListOf(isPlainObject, MAX_FILES),
};

const CARD = { nick: isNick, timestamp: isCount };
const AT = { at: isCount };

const BODIES = {
  message: isShape(
    { content: isText(POST_LENGTH), ...CARD },
    {
      ...ATTACHED,
      title: isTitle,
      replyTo: isOpId,
      quote: isText(QUOTE_LENGTH),
      forwarded: isShape({ chat: isChat, op: isOpId, nick: isNick }),
    },
  ),
  edit: isShape(
    { content: isText(POST_LENGTH), edited: isCount },
    { title: isTitle, mentions: isMentions },
  ),
  delete: isShape(AT),
  restore: isShape(AT),
  react: isShape({
    reactions: isListOf(isMatch(REACTION), MAX_REACTIONS, itself),
  }),
  vote: isShape({
    choices: isListOf(
      isShape({ label: isText(POST_LENGTH), occurrence: isCount }),
      MAX_CHOICES,
      (choice) => `${choice.occurrence}:${choice.label}`,
    ),
  }),
  pin: isShape(AT),
  unpin: isShape(AT),
  call: isShape({ call: isText(CALL_LENGTH), title: isTitle, ...CARD }),
  recording: isShape({ call: isText(CALL_LENGTH), ...CARD }),
  end: isShape(AT, { peak: isCount, names: isCallNames }),
  members: isShape(
    {
      prior: isCount,
      add: isListOf(
        isShape({ userId: isUserId, role: isOneOf(ROLES) }),
        MAX_MEMBERS,
        (item) => item.userId,
      ),
      remove: isListOf(isUserId, MAX_MEMBERS, itself),
    },
    {
      founding: isShape({
        mode: isOneOf(MODES),
        writers: isOneOf(WRITERS),
        founder: isUserId,
        salt: (value) => isB64u(value, SALT_BYTES),
      }),
    },
  ),
  about: isShape(
    { name: isName },
    { description: isText(MESSAGE_LENGTH), picture: isPlainObject },
  ),
  profile: isShape({
    picture: (value) => value === null || isPlainObject(value),
  }),
};

// A change names each account once and changes something
const isMembersChange = ({ add, remove }) =>
  add.length + remove.length > 0 &&
  add.every((item) => !remove.includes(item.userId));

const isSealed = (chat, type) =>
  chat.mode === 'closed' && !CLEAR.includes(type);

const isShown = (type) => SHOWN.includes(type);

// An `about` names the `about` it replaces, '' for the first one
const isTargetOf = (type, target) => {
  if (has(TARGETS, type)) return isOpId(target);
  if (type === 'about') return target === '' || isOpId(target);
  return target === '';
};

const fitsTarget = (type, targetType) =>
  has(TARGETS, type) && TARGETS[type].includes(targetType);

const filesOf = (body) => {
  const files = body.files ?? [];
  const picture = body.picture ?? null;
  return picture === null ? files : [...files, picture];
};

const checkBody = (type, body) => {
  if (!has(BODIES, type) || !BODIES[type](body)) fail('entry/body');
  const isQuote = has(body, 'quote') && !has(body, 'replyTo');
  if (isQuote) fail('entry/body');
  if (!filesOf(body).every(FILE)) fail('entry/files');
  if (type === 'members' && !isMembersChange(body)) fail('entry/body');
  const isLateFounding = has(body, 'founding') && body.prior !== 0;
  if (type === 'members' && isLateFounding) fail('entry/founding');
  return body;
};

const namesOf = (file) =>
  file.details === '' ? [file.blob] : [file.blob, file.details];

const checkFiles = (header, body) => {
  const files = filesOf(body);
  const isSealedFile = isSealed(chatOf(header.scope), header.type);
  const isKeyed = (file) => (file.key !== '') === isSealedFile;
  if (!files.every(isKeyed)) fail('entry/files');
  const named = files.flatMap(namesOf);
  if (!named.every((id) => header.blobs.includes(id))) fail('entry/blobs');
};

const checkContent = (header, body) => {
  if (header.type === 'keys') {
    readKeysBody(body);
    return body;
  }
  checkBody(header.type, body);
  checkFiles(header, body);
  return body;
};

const shownAs = ({ scope, writers = 'all' }) => {
  const chat = chatOf(scope);
  if (chat.kind !== 'chat') return SHOWN_KINDS[chat.kind];
  if (writers === 'leaders') return 'feed';
  return chat.mode === 'open' ? 'chat' : 'group';
};

const typesOf = (shown) => SHOWN_TYPES[shown] ?? [];

const chatIdOf = async (founding) => {
  const { mode, writers, founder, salt } = founding;
  const body = { mode, writers, founder, salt };
  const digest = await hashBody('chat-id', body, FOUNDING_MAX_BYTES);
  return b64u(digest.slice(0, ID_BYTES));
};

const isOwnerIn = (body, userId) =>
  body.add.some((item) => item.userId === userId && item.role === 'owner');

const isFoundingOf = (chat, header, body) => {
  const { founding } = body;
  if (founding === undefined || body.remove.length > 0) return false;
  const isClosedFeed = founding.writers === 'leaders' && chat.mode === 'closed';
  return (
    founding.mode === chat.mode &&
    founding.founder === header.userId &&
    !isClosedFeed &&
    isOwnerIn(body, founding.founder)
  );
};

const checkFounding = async (scope, header, body) => {
  const chat = chatOf(scope);
  const isFirst = chat.kind === 'chat' && body.prior === 0;
  if (!isFirst) {
    if (has(body, 'founding')) fail('entry/founding');
    return null;
  }
  if (!isFoundingOf(chat, header, body)) fail('entry/founding');
  const id = await chatIdOf(body.founding);
  if (id !== chat.id) fail('entry/founding');
  return body.founding;
};

const isAuthor = (chat, userId) => {
  if (chat.kind !== 'direct') return true;
  const { low, high } = peersOf(chat.id);
  return userId === low || userId === high;
};

const checkListKey = (header, sealed) => {
  const isKey = sealed
    ? isB64u(header.key, COMMIT_BYTES) && isB64u(header.salt, SALT_BYTES)
    : header.key === '' && header.salt === '';
  if (!isKey) fail('entry/key');
};

const isRecordRef = (value) =>
  value === null ||
  (hasExactKeys(value, RECORD_FIELDS) &&
    isCount(value.seq) &&
    isHex(value.hash, RECORD_HASH_BYTES));

// Every digest the author stores under the operation: the blobs and
// their chunks
const isParts = ({ parts, blobs }) =>
  isCount(parts, MAX_PARTS) &&
  parts >= blobs.length &&
  (parts === 0) === (blobs.length === 0);

const checkHeader = (header) => {
  if (header.v !== LIST_VERSION) fail('entry/version');
  const chat = chatOf(header.scope);
  if (!isRecordRef(header.record)) fail('entry/header');
  const isIds =
    isUserId(header.userId) &&
    isDeviceId(header.deviceId) &&
    isOpId(header.opId);
  const isBlobs = isListOf(isDigest, MAX_BLOBS, itself)(header.blobs);
  if (!isIds || !isCount(header.seen) || !isBlobs) fail('entry/header');
  if (!isParts(header)) fail('entry/header');
  const { type, target } = header;
  if (!KINDS[chat.kind].includes(type)) fail('entry/type');
  if (type === 'keys' && chat.mode !== 'closed') fail('entry/type');
  if (!isTargetOf(type, target)) fail('entry/target');
  if (!isAuthor(chat, header.userId)) fail('entry/scope');
  checkListKey(header, isSealed(chat, type));
  try {
    canonical(header, HEADER_MAX_BYTES);
  } catch {
    fail('entry/size');
  }
  return chat;
};

const headerOf = (record) => {
  const header = {};
  for (const name of LIST_HEADER_NAMES) header[name] = record[name];
  return header;
};

const encode = (value, maxBytes, code) => {
  try {
    return canonical(value, maxBytes);
  } catch (error) {
    return fail(error.code === 'canonical/oversize' ? 'entry/size' : code);
  }
};

const decode = (input, maxBytes, code) => {
  try {
    return parseCanonical(input, maxBytes);
  } catch (error) {
    return fail(error.code === 'canonical/oversize' ? 'entry/size' : code);
  }
};

const entryDigest = (text) => sha256Hex(utf8(text));

const signedOf = async (header, bytes) => ({
  ...header,
  content: hex(await sha256(bytes)),
});

const derive = async (material, header) => {
  const hash = await sha256(canonical(header, HEADER_MAX_BYTES));
  const info = concat(prefix('op-key'), hash);
  const salt = unb64u(header.salt, SALT_BYTES);
  const okm = await hkdf(material, salt, info, 44);
  return { hash, key: okm.slice(0, 32), nonce: okm.slice(32, 44) };
};

const draftListHeader = (options, key) => ({
  v: LIST_VERSION,
  scope: options.scope,
  userId: options.userId,
  deviceId: options.deviceId,
  opId: options.opId ?? randomId(),
  type: options.type,
  target: options.target ?? '',
  seen: options.seen ?? 0,
  blobs: (options.blobs ?? []).toSorted(),
  parts: options.parts ?? (options.blobs ?? []).length,
  key: key === null ? '' : key.commit,
  salt: key === null ? '' : b64u(randomBytes(SALT_BYTES)),
  record: options.record ?? null,
});

const finish = async (header, payload, bytes, signPrivate) => {
  const sig = await signOperation(signPrivate, await signedOf(header, bytes));
  const text = canonicalText({ ...header, ...payload, sig });
  if (utf8(text).length > ENTRY_MAX_BYTES) fail('entry/size');
  return { text, header, opId: header.opId };
};

const createWith = (header, options) => {
  checkHeader(header);
  const body = checkContent(header, options.body);
  const bytes = encode(body, BODY_MAX_BYTES, 'entry/body');
  return finish(header, { body }, bytes, options.signPrivate);
};

const sealWith = async (header, options) => {
  checkHeader(header);
  const body = checkContent(header, options.body);
  const plaintext = encode(body, BODY_MAX_BYTES, 'entry/body');
  const derived = await derive(options.key.material, header);
  const ct = await aesSeal(derived.key, derived.nonce, plaintext, derived.hash);
  return finish(header, { ct: b64u(ct) }, ct, options.signPrivate);
};

const createListEntry = (options) =>
  createWith(draftListHeader(options, null), options);

const sealListEntry = (options) =>
  sealWith(draftListHeader(options, options.key), options);

const readCt = (text) => {
  if (!isB64u(text)) fail('entry/fields');
  const ct = unb64u(text);
  const isSized = ct.length >= TAG_BYTES;
  if (!isSized || ct.length > BODY_MAX_BYTES + TAG_BYTES) fail('entry/size');
  return ct;
};

const readEntry = (text) => {
  if (typeof text !== 'string') fail('entry/parse');
  const record = decode(text, ENTRY_MAX_BYTES, 'entry/parse');
  if (!isPlainObject(record)) fail('entry/parse');
  const sealed = has(record, 'ct');
  if (record.v !== LIST_VERSION) fail('entry/version');
  const names = LIST_HEADER_NAMES.concat(sealed ? 'ct' : 'body', 'sig');
  if (!hasExactKeys(record, names)) fail('entry/fields');
  const header = headerOf(record);
  const chat = checkHeader(header);
  if (sealed !== isSealed(chat, header.type)) fail('entry/mode');
  if (!isB64u(record.sig, 64)) fail('entry/fields');
  const ct = sealed ? readCt(record.ct) : null;
  const body = sealed ? null : checkContent(header, record.body);
  const bytes = sealed ? ct : encode(body, BODY_MAX_BYTES, 'entry/body');
  return { text, header, chat, body, ct, bytes, sig: record.sig };
};

const readStored = (entry) => {
  const { seq, period, operation } = entry;
  if (entry.erased) return { seq, period, operation, shown: 0, entry: null };
  const { content } = entry;
  const isStored =
    hasExactKeys(content, STORED_NAMES) && isCount(content.shown);
  if (!isStored) fail('entry/stored');
  const parsed = readEntry(content.op);
  if (parsed.header.opId !== operation) fail('entry/stored');
  return { seq, period, operation, shown: content.shown, entry: parsed };
};

const createEntryReader = () => {
  const known = new WeakMap();
  return (entry) => {
    if (entry.erased) return null;
    const found = known.get(entry);
    if (found !== undefined) return found;
    const parsed = readStored(entry).entry;
    Object.freeze(parsed.header);
    known.set(entry, Object.freeze(parsed));
    return parsed;
  };
};

const verifyListEntry = async (parsed, account, period = Infinity) => {
  const { header, bytes, sig } = parsed;
  if (header.v !== LIST_VERSION) fail('entry/version');
  const isOwn = account !== null && account.userId === header.userId;
  if (!isOwn) fail('entry/unknown-sender');
  if (!isFullAt(account, header.deviceId, period)) fail('entry/denied');
  const device = deviceOf(account, header.deviceId);
  const body = await signedOf(header, bytes);
  const isValid = await verifySignature(unb64u(device.sign), body, sig);
  if (!isValid) fail('entry/signature');
  return device;
};

const openEntry = async (parsed, material) => {
  if (parsed.body !== null) return parsed.body;
  const { header, ct } = parsed;
  const derived = await derive(material, header);
  let plaintext;
  try {
    plaintext = await aesOpen(derived.key, derived.nonce, ct, derived.hash);
  } catch {
    return fail('entry/decrypt');
  }
  const body = decode(plaintext, BODY_MAX_BYTES, 'entry/body');
  return checkContent(header, body);
};

// Bytes of a text in the message of a call, where JSON escapes it again
const wireBytes = (text) => utf8(JSON.stringify(text)).length + 1;

export {
  LIST_VERSION,
  ENTRY_MAX_BYTES,
  BATCH_BYTES,
  HEADER_MAX_BYTES,
  BODY_MAX_BYTES,
  MAX_BLOBS,
  MAX_FILES,
  MAX_MENTIONS,
  MAX_PARTS,
  MESSAGE_LENGTH,
  POST_LENGTH,
  QUOTE_LENGTH,
  NAME_LENGTH,
  MENTION_TAG,
  MENTION_PEER,
  MODES,
  WRITERS,
  ROLES,
  TYPES,
  SHOWN,
  KINDS,
  TARGETS,
  chatOf,
  isChat,
  isListed,
  isRostered,
  shownAs,
  typesOf,
  chatIdOf,
  checkFounding,
  isRecordRef,
  isParts,
  isShown,
  isSealed,
  fitsTarget,
  isTargetOf,
  checkBody,
  filesOf,
  entryDigest,
  signedOf,
  derive,
  finish,
  createListEntry,
  sealListEntry,
  readCt,
  readEntry,
  readStored,
  createEntryReader,
  verifyListEntry,
  openEntry,
  wireBytes,
};
