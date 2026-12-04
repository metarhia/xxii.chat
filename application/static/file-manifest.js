import {
  fail,
  b64u,
  unb64u,
  hex,
  unhex,
  isB64u,
  isHex,
  hasExactKeys,
  isPlainObject,
  isUserText,
  canonical,
  parseCanonical,
  canonicalText,
  prefix,
  concat,
  utf8,
} from './canonical.js';
import {
  randomBytes,
  hash,
  hashBody,
  hkdf,
  aesSeal,
  aesOpen,
} from './suite.js';
import { isRandomId, isUserId, randomId } from './ids.js';
import { parseScope } from './scopes.js';

const VERSION = 1;
const MIN_CHUNK = 1024;
const DEFAULT_CHUNK = 1024 * 1024;
const MAX_CHUNK = 16 * 1024 * 1024;
const MAX_CHUNKS = 16384;
const MAX_LENGTH = MAX_CHUNK * MAX_CHUNKS;
const MANIFEST_MAX_BYTES = 3 * 1024 * 1024;
const BLOB_MAX_BYTES = 4 * 1024 * 1024 + 64 * 1024;
const HEADER_MAX_BYTES = 1024;
const MAX_EPOCH = 0xffffffff;
const SALT_BYTES = 16;
const TAG_BYTES = 16;
const STATES = new Set(['final', 'deleted']);
const KINDS = new Set(['file', 'image', 'video', 'audio', 'recording']);
const MIME =
  /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;
const ENTRY = /^[0-9a-f]{128}$/;
const MAX_NAME_BYTES = 640;
const MAX_NAME_POINTS = 160;
const MAX_MEDIA_NUMBER = 0xffffffff;
const MANIFEST_NAMES = [
  'v',
  'scope',
  'key',
  'fileId',
  'rev',
  'state',
  'parent',
  'at',
  'length',
  'chunkSize',
  'salt',
  'root',
  'media',
  'chunks',
];
const BLOB_NAMES = [
  'v',
  'scope',
  'owner',
  'fileId',
  'rev',
  'keyEpoch',
  'keyId',
  'salt',
  'ct',
];
const MEDIA_REQUIRED = ['name', 'mime'];
const MEDIA_OPTIONAL = ['kind', 'width', 'height', 'duration'];

const isCount = (value, max) =>
  Number.isSafeInteger(value) && value >= 0 && value <= max;

const blobIdOf = async (bytes) => hex(await hash('file-blob', bytes));

const plainHashOf = async (bytes) => hex(await hash('file-plain', bytes));

const chunkCount = (length, chunkSize) => Math.ceil(length / chunkSize);

const chunkLength = (manifest, index) => {
  const { length, chunkSize } = manifest;
  const last = chunkCount(length, chunkSize) - 1;
  if (!isCount(index, last)) fail('file/chunk-index');
  return index < last ? chunkSize : length - index * chunkSize;
};

const rootOf = async (length, chunkSize, plains) => {
  const head = new Uint8Array(12);
  const view = new DataView(head.buffer);
  view.setBigUint64(0, BigInt(length));
  view.setUint32(8, chunkSize);
  const body = concat(...plains.map((plain) => unhex(plain, 32)));
  return hex(await hash('file-root', concat(head, body)));
};

const checkKey = (key) => {
  if (!hasExactKeys(key, ['owner', 'epoch', 'keyId'])) fail('file/key');
  if (!isUserId(key.owner) || !isRandomId(key.keyId)) fail('file/key');
  if (!isCount(key.epoch, MAX_EPOCH)) fail('file/key');
};

const checkMedia = (media) => {
  if (!isPlainObject(media)) fail('file/media');
  const names = Object.keys(media);
  const allowed = [...MEDIA_REQUIRED, ...MEDIA_OPTIONAL];
  if (!MEDIA_REQUIRED.every((name) => names.includes(name))) {
    fail('file/media');
  }
  if (!names.every((name) => allowed.includes(name))) fail('file/media');
  const { name, mime, kind } = media;
  if (!isUserText(name, MAX_NAME_BYTES, MAX_NAME_POINTS)) fail('file/media');
  if (typeof mime !== 'string' || !MIME.test(mime)) fail('file/media');
  if (kind !== undefined && !KINDS.has(kind)) fail('file/media');
  for (const field of ['width', 'height', 'duration']) {
    const value = media[field];
    if (value !== undefined && !isCount(value, MAX_MEDIA_NUMBER)) {
      fail('file/media');
    }
  }
};

const checkShape = (manifest) => {
  if (!hasExactKeys(manifest, MANIFEST_NAMES)) fail('file/manifest-fields');
  if (manifest.v !== VERSION) fail('file/manifest-version');
  parseScope(manifest.scope);
  checkKey(manifest.key);
  const { fileId, rev, state, parent, at, salt, root } = manifest;
  if (!isRandomId(fileId)) fail('file/manifest-file-id');
  if (!isCount(rev, MAX_EPOCH)) fail('file/manifest-rev');
  if (!STATES.has(state)) fail('file/manifest-state');
  if (parent !== null && !isHex(parent, 32)) fail('file/manifest-parent');
  if (!isCount(at, Number.MAX_SAFE_INTEGER)) fail('file/manifest-at');
  if (!isB64u(salt, SALT_BYTES) || !isHex(root, 32)) fail('file/manifest-hash');
};

const checkChunks = async (manifest) => {
  const { length, chunkSize, chunks, state, media, root } = manifest;
  if (!isCount(chunkSize, MAX_CHUNK) || chunkSize < MIN_CHUNK) {
    fail('file/manifest-chunk-size');
  }
  if (!isCount(length, MAX_LENGTH)) fail('file/manifest-length');
  const count = chunkCount(length, chunkSize);
  if (count > MAX_CHUNKS) fail('file/manifest-length');
  const isList = Array.isArray(chunks) && chunks.length === count;
  if (!isList || !chunks.every((entry) => ENTRY.test(entry))) {
    fail('file/manifest-chunks');
  }
  if (state === 'deleted') {
    if (length !== 0 || media !== null) fail('file/manifest-deleted');
  } else {
    checkMedia(media);
  }
  const plains = chunks.map((entry) => entry.slice(64));
  const actual = await rootOf(length, chunkSize, plains);
  if (actual !== root) fail('file/manifest-root');
};

const validateManifest = async (manifest) => {
  checkShape(manifest);
  await checkChunks(manifest);
  return manifest;
};

const entryOf = (manifest, index) => {
  const entry = manifest.chunks[index];
  if (entry === undefined) fail('file/chunk-index');
  return { id: entry.slice(0, 64), plain: entry.slice(64) };
};

const createManifest = async (options) => {
  const { scope, key, chunks, length, chunkSize, media } = options;
  const { fileId = randomId(), rev = 0, parent = null } = options;
  const { state = 'final', at = Date.now() } = options;
  const salt = options.salt ?? randomBytes(SALT_BYTES);
  const plains = chunks.map((chunk) => chunk.plain);
  const root = await rootOf(length, chunkSize, plains);
  const entries = chunks.map((chunk) => chunk.id + chunk.plain);
  const manifest = {
    v: VERSION,
    scope,
    key: { owner: key.owner, epoch: key.epoch, keyId: key.keyId },
    fileId,
    rev,
    state,
    parent,
    at,
    length,
    chunkSize,
    salt: typeof salt === 'string' ? salt : b64u(salt),
    root,
    media: media ?? null,
    chunks: entries,
  };
  return validateManifest(manifest);
};

const createTombstone = async (previous, options = {}) => {
  const { parent = null, at = Date.now() } = options;
  const rev = options.rev ?? previous.rev + 1;
  const { scope, key, fileId, salt, chunkSize } = previous;
  const base = { scope, key, fileId, rev, parent, at, salt, chunkSize };
  return createManifest({ ...base, state: 'deleted', length: 0, chunks: [] });
};

const contentKeyOf = (keyring, scope, key) => {
  const ref = keyring.find(scope, key.keyId);
  if (ref === null) fail('file/no-key');
  if (ref.owner !== key.owner || ref.epoch !== key.epoch) {
    fail('file/key-mismatch');
  }
  return keyring.material(ref);
};

const deriveKey = async (contentKey, salt, purpose, header) => {
  const aad = await hashBody(purpose, header, HEADER_MAX_BYTES);
  const info = concat(prefix(`${purpose}-key`), aad);
  const okm = await hkdf(contentKey, salt, info, 44);
  return { key: okm.slice(0, 32), nonce: okm.slice(32, 44), aad };
};

const sealManifest = async (options) => {
  const { keyring, manifest } = options;
  const { scope, fileId, rev } = manifest;
  await validateManifest(manifest);
  const owner = manifest.key.owner;
  const ref = options.ref ?? keyring.latest(scope, owner);
  if (ref === null) fail('file/no-key');
  const salt = options.salt ?? randomBytes(SALT_BYTES);
  const keyEpoch = ref.epoch;
  const keyId = ref.keyId;
  const header = { v: VERSION, scope, owner: ref.owner, fileId, rev };
  const full = { ...header, keyEpoch, keyId, salt: b64u(salt) };
  const contentKey = keyring.material(ref);
  const derived = await deriveKey(contentKey, salt, 'file-manifest', full);
  const plaintext = canonical(manifest, MANIFEST_MAX_BYTES);
  const sealed = await aesSeal(
    derived.key,
    derived.nonce,
    plaintext,
    derived.aad,
  );
  const text = canonicalText({ ...full, ct: b64u(sealed) });
  if (text.length > BLOB_MAX_BYTES) fail('file/manifest-size');
  return { text, id: await blobIdOf(utf8(text)), header: full };
};

const parseBlob = (text) => {
  const isText = typeof text === 'string' && text.length <= BLOB_MAX_BYTES;
  if (!isText) fail('file/manifest-size');
  const record = parseCanonical(text, BLOB_MAX_BYTES);
  if (!hasExactKeys(record, BLOB_NAMES)) fail('file/blob-fields');
  if (record.v !== VERSION) fail('file/manifest-version');
  parseScope(record.scope);
  const { owner, fileId, rev, keyEpoch, keyId, salt, ct } = record;
  const isIds = isUserId(owner) && isRandomId(fileId) && isRandomId(keyId);
  const isNumbers = isCount(rev, MAX_EPOCH) && isCount(keyEpoch, MAX_EPOCH);
  const isBytes = isB64u(salt, SALT_BYTES) && isB64u(ct);
  if (!isIds || !isNumbers || !isBytes) fail('file/blob-fields');
  return record;
};

const openManifest = async (options) => {
  const { keyring, text, id } = options;
  const record = parseBlob(text);
  const actual = await blobIdOf(utf8(text));
  if (id !== undefined && id !== actual) fail('file/manifest-id');
  const { ct, ...header } = record;
  const { scope, owner, keyEpoch, keyId } = header;
  const contentKey = contentKeyOf(keyring, scope, {
    owner,
    epoch: keyEpoch,
    keyId,
  });
  const salt = unb64u(header.salt, SALT_BYTES);
  const derived = await deriveKey(contentKey, salt, 'file-manifest', header);
  const sealed = unb64u(ct);
  if (sealed.length < TAG_BYTES) fail('file/manifest-decrypt');
  let plaintext = null;
  try {
    plaintext = await aesOpen(derived.key, derived.nonce, sealed, derived.aad);
  } catch {
    fail('file/manifest-decrypt');
  }
  const manifest = parseCanonical(plaintext, MANIFEST_MAX_BYTES);
  await validateManifest(manifest);
  const same = manifest.scope === scope && manifest.fileId === header.fileId;
  if (!same || manifest.rev !== header.rev) fail('file/manifest-mismatch');
  return { manifest, id: actual, header };
};

const rangeOf = (manifest, start, end) => {
  const { length, chunkSize } = manifest;
  const isRange = isCount(start, length) && isCount(end, length);
  if (!isRange || start > end) fail('file/range');
  if (start === end) return [];
  const first = Math.floor(start / chunkSize);
  const last = Math.floor((end - 1) / chunkSize);
  const parts = [];
  for (let index = first; index <= last; index++) {
    const base = index * chunkSize;
    const from = Math.max(start, base) - base;
    const to = Math.min(end, base + chunkLength(manifest, index)) - base;
    parts.push({ index, from, to });
  }
  return parts;
};

export {
  VERSION,
  MIN_CHUNK,
  DEFAULT_CHUNK,
  MAX_CHUNK,
  MAX_CHUNKS,
  MAX_LENGTH,
  TAG_BYTES,
  blobIdOf,
  plainHashOf,
  chunkCount,
  chunkLength,
  rootOf,
  validateManifest,
  entryOf,
  createManifest,
  createTombstone,
  contentKeyOf,
  deriveKey,
  sealManifest,
  openManifest,
  rangeOf,
};
