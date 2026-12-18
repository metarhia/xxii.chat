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
import { randomBytes, sha256, hashBody, hkdf } from './suite.js';
import { aesSeal, aesOpen } from './suite.js';
import { isDeviceId, isRandomId, isUserId, randomId } from './ids.js';
import { signOperation, verifySignature } from './operation-auth.js';
import { deviceOf, isFullAt } from './account-list.js';
import { nameOf } from './account-keys.js';
import { personalScope } from './scopes.js';
import { isRecordRef } from './chat-entry.js';
import { canonical as stateText, isDelta } from './globalstorage.js';
import { assign, diff, materialize, merge } from './globalstorage.js';

const VERSION = 1;
const ENTRY_MAX_BYTES = 262144;
const HEADER_MAX_BYTES = 8192;
const BODY_MAX_BYTES = 196608;
const LIVE_MAX_BYTES = 4194304;
const SALT_BYTES = 16;
const NAME_BYTES = 32;
const HASH_BYTES = 32;
const TAG_BYTES = 16;
const MAX_BLOBS = 64;
const MAX_PARTS = 65536;
const MAX_RECORD = 128;
const RECORD = /^[a-z][a-z0-9-]{0,31}:[\w.:/@=+~-]+$/;
const MAX_NUMBER = 0xffffffff;
const HOUR_MS = 60 * 60 * 1000;
const TYPES = ['set', 'remove', 'checkpoint'];
const HEADER = [
  'v',
  'scope',
  'userId',
  'deviceId',
  'opId',
  'type',
  'name',
  'prev',
  'number',
  'blobs',
  'parts',
  'salt',
  'record',
];

const decoder = new TextDecoder('utf-8', { fatal: true });

const isDigest = (value) => isHex(value, 32);

const isBlobs = (blobs) =>
  Array.isArray(blobs) &&
  blobs.length <= MAX_BLOBS &&
  blobs.every(isDigest) &&
  blobs.every((blob, at) => at === 0 || blobs[at - 1] < blob);

// Every digest stored under the operation: the blobs, their details and
// chunks
const isParts = ({ parts, blobs }) =>
  isCount(parts, MAX_PARTS) &&
  parts >= blobs.length &&
  (parts === 0) === (blobs.length === 0);

// The clear name of a record: `<collection>:<target>`
const isRecordId = (id) =>
  typeof id === 'string' && id.length <= MAX_RECORD && RECORD.test(id);

// A checkpoint names no record and has `prev` at the head its `live` was
// taken at; `set` and `remove` name one by its MAC
const isShaped = (header) => {
  const { type, name, blobs, salt } = header;
  if (type === 'checkpoint') {
    return name === '' && blobs.length === 0 && salt === '';
  }
  const isNamed = isB64u(name, NAME_BYTES) && isB64u(salt, SALT_BYTES);
  return isNamed && (type === 'set' || blobs.length === 0);
};

const checkHeader = (header) => {
  const { v, scope, userId, deviceId, opId, type } = header;
  if (v !== VERSION) fail('entry/version');
  const isOwn = isUserId(userId) && scope === `personal:${userId}`;
  const isIds = isOwn && isDeviceId(deviceId) && isRandomId(opId);
  if (!isIds) fail('entry/header');
  if (!TYPES.includes(type)) fail('entry/type');
  const isCounts = isCount(header.prev) && isCount(header.number, MAX_NUMBER);
  const isFiles = isBlobs(header.blobs) && isParts(header);
  const isRefs = isFiles && isRecordRef(header.record);
  if (!isCounts || !isRefs) fail('entry/header');
  if (!isShaped(header)) fail('entry/fields');
  return header;
};

const headerOf = (record) => {
  const header = {};
  for (const name of HEADER) header[name] = record[name];
  return header;
};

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

const finish = async (header, payload, bytes, signPrivate) => {
  const sig = await signOperation(signPrivate, await signedOf(header, bytes));
  const text = canonicalText({ ...header, ...payload, sig });
  if (utf8(text).length > ENTRY_MAX_BYTES) fail('entry/size');
  return { text, header, opId: header.opId };
};

const contentOf = (type, clear, state) => {
  if (!isRecordId(clear)) fail('entry/body');
  if (type === 'remove') return { name: clear };
  if (!isDelta(state)) fail('entry/body');
  return { name: clear, state };
};

// `set` holds the whole CRDT state of the record, `remove` only its name;
// both sealed with the personal key of `number`
const createPersonalEntry = async (options) => {
  const { userId, deviceId, signPrivate, type, clear, state } = options;
  const header = checkHeader({
    v: VERSION,
    scope: personalScope(userId),
    userId,
    deviceId,
    opId: options.opId ?? randomId(),
    type,
    name: await nameOf(options.nameKey, clear),
    prev: options.prev,
    number: options.number,
    blobs: (options.blobs ?? []).toSorted(),
    parts: options.parts ?? (options.blobs ?? []).length,
    salt: b64u(randomBytes(SALT_BYTES)),
    record: options.record ?? null,
  });
  if (type === 'checkpoint') fail('entry/type');
  const plaintext = utf8(stateText(contentOf(type, clear, state)));
  if (plaintext.length > BODY_MAX_BYTES) fail('entry/size');
  const derived = await derive(options.material, header);
  const ct = await aesSeal(derived.key, derived.nonce, plaintext, derived.hash);
  return finish(header, { ct: b64u(ct) }, ct, signPrivate);
};

const createCheckpoint = async (options) => {
  const { userId, deviceId, signPrivate, number, live, prev } = options;
  const header = checkHeader({
    v: VERSION,
    scope: personalScope(userId),
    userId,
    deviceId,
    opId: options.opId ?? randomId(),
    type: 'checkpoint',
    name: '',
    prev,
    number,
    blobs: [],
    parts: 0,
    salt: '',
    record: options.record ?? null,
  });
  if (!isB64u(live, HASH_BYTES)) fail('entry/fields');
  return finish(header, { live }, unb64u(live, HASH_BYTES), signPrivate);
};

const readCt = (text) => {
  if (!isB64u(text)) fail('entry/fields');
  const ct = unb64u(text);
  const isSized = ct.length >= TAG_BYTES;
  if (!isSized || ct.length > BODY_MAX_BYTES + TAG_BYTES) fail('entry/size');
  return ct;
};

const decode = (text) => {
  try {
    return parseCanonical(text, ENTRY_MAX_BYTES);
  } catch (error) {
    return fail(
      error.code === 'canonical/oversize' ? 'entry/size' : 'entry/parse',
    );
  }
};

const readPersonalEntry = (text) => {
  if (typeof text !== 'string') fail('entry/parse');
  const record = decode(text);
  if (!isPlainObject(record)) fail('entry/parse');
  const isPoint = record.type === 'checkpoint';
  const names = HEADER.concat(isPoint ? 'live' : 'ct', 'sig');
  if (!hasExactKeys(record, names)) fail('entry/fields');
  const header = checkHeader(headerOf(record));
  if (!isB64u(record.sig, 64)) fail('entry/fields');
  if (isPoint && !isB64u(record.live, HASH_BYTES)) fail('entry/fields');
  const ct = isPoint ? null : readCt(record.ct);
  const live = isPoint ? record.live : null;
  const bytes = isPoint ? unb64u(live, HASH_BYTES) : ct;
  return { text, header, ct, live, bytes, sig: record.sig };
};

// A full device of the account at `period`; the newest number is the
// node's check, a device only refuses a number it does not know yet
const verifyPersonalEntry = async (parsed, account, period = Infinity) => {
  const { header, bytes, sig } = parsed;
  const isOwn = account !== null && account.userId === header.userId;
  if (!isOwn) fail('entry/unknown-sender');
  if (!isFullAt(account, header.deviceId, period)) fail('entry/denied');
  if (header.number > account.number) fail('entry/key');
  const device = deviceOf(account, header.deviceId);
  const body = await signedOf(header, bytes);
  const isValid = await verifySignature(unb64u(device.sign), body, sig);
  if (!isValid) fail('entry/signature');
  return device;
};

const parseContent = (plaintext) => {
  try {
    return JSON.parse(decoder.decode(plaintext));
  } catch {
    return fail('entry/body');
  }
};

// The clear name inside must be the one the MAC in the header names
const openPersonalEntry = async (parsed, material, nameKey) => {
  const { header, ct } = parsed;
  if (ct === null) fail('entry/type');
  const derived = await derive(material, header);
  let plaintext;
  try {
    plaintext = await aesOpen(derived.key, derived.nonce, ct, derived.hash);
  } catch {
    return fail('entry/decrypt');
  }
  const content = parseContent(plaintext);
  const isSet = header.type === 'set';
  const fields = isSet ? ['name', 'state'] : ['name'];
  const isShape = hasExactKeys(content, fields) && isRecordId(content.name);
  if (!isShape || (isSet && !isDelta(content.state))) fail('entry/body');
  const isCanonical = stateText(content) === decoder.decode(plaintext);
  if (!isCanonical) fail('entry/body');
  const name = await nameOf(nameKey, content.name);
  if (name !== header.name) fail('entry/name');
  return content;
};

const byName = (a, b) => (a[0] < b[0] ? -1 : 1);

// The living `set` entries by name, as a checkpoint names them
const liveOf = async (index) => {
  const live = [...index.entries()].sort(byName);
  return b64u(await hashBody('personal-live', { live }, LIVE_MAX_BYTES));
};

// Names touched after the checkpoint take the `prev` of their first
// later entry there, 0 meaning absent
const indexAt = (index, later) => {
  const at = new Map(index);
  const seen = new Set();
  for (const { type, name, prev } of later) {
    if (type === 'checkpoint' || seen.has(name)) continue;
    seen.add(name);
    if (prev === 0) at.delete(name);
    else at.set(name, prev);
  }
  return at;
};

const replay = (start, later) => {
  const at = new Map(start);
  for (const { seq, type, name, prev } of later) {
    if (type === 'checkpoint') continue;
    if (prev !== (at.get(name) ?? 0)) fail('personal/index');
    if (type === 'set') at.set(name, seq);
    else at.delete(name);
  }
  return at;
};

const isSameIndex = (a, b) => {
  if (a.size !== b.size) return false;
  for (const name of a.keys()) {
    if (a.get(name) !== b.get(name)) return false;
  }
  return true;
};

// A checkpoint was taken at the head right before it
const isPlaced = (checkpoint) => checkpoint.prev === checkpoint.seq - 1;

// PD3: the index the node gives, rebuilt at its newest checkpoint, must
// give that checkpoint's `live`, and the later entries must lead to it
const checkIndex = async ({ index, checkpoint, later }) => {
  const start = checkpoint === null ? new Map() : indexAt(index, later);
  if (checkpoint !== null) {
    const live = await liveOf(start);
    const isLive = isPlaced(checkpoint) && live === checkpoint.live;
    if (!isLive) fail('personal/index');
  }
  const replayed = replay(start, later);
  if (!isSameIndex(replayed, index)) fail('personal/index');
};

// PD2: after a full device was added since the last checkpoint, and with
// the first write an hour after it
const isCheckpointDue = (last, account, period) => {
  if (last === null) return true;
  if (period - last.period >= HOUR_MS) return true;
  const isAdded = (device) =>
    device.kind === 'full' && device.added > last.period;
  return account.devices.some(isAdded);
};

const stampOf = (time, replica) => ({ time, replica });

// A change of fields as a CRDT delta; `null` clears a field
const changeOf = (fields, stamp) => assign(fields, stamp);

// What is written: the newest living state joined with the own pending
const writtenOf = (living, pending) => merge(living ?? {}, pending);

// What of the pending change a written state does not hold yet
const restOf = (written, pending) => diff(written, pending);

const isEmpty = (delta) => Object.keys(delta).length === 0;

// Plain values without cleared fields; `null` when none is left
const valueOf = (state) => {
  const found = materialize(state ?? {});
  const value = {};
  for (const name of Object.keys(found ?? {})) {
    if (found[name] !== null) value[name] = found[name];
  }
  return Object.keys(value).length === 0 ? null : value;
};

export {
  HOUR_MS,
  isRecordId,
  createPersonalEntry,
  createCheckpoint,
  readPersonalEntry,
  verifyPersonalEntry,
  openPersonalEntry,
  liveOf,
  isPlaced,
  checkIndex,
  isCheckpointDue,
  stampOf,
  changeOf,
  writtenOf,
  restOf,
  isEmpty,
  valueOf,
};
