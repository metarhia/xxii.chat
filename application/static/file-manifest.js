import {
  fail,
  b64u,
  unb64u,
  hex,
  isB64u,
  hasExactKeys,
  parseCanonical,
  canonicalText,
  canonical,
  prefix,
  concat,
  utf8,
  isCount,
} from './canonical.js';
import {
  randomBytes,
  sha256,
  hash,
  hashBody,
  hkdf,
  hmac,
  aesSeal,
  aesOpen,
} from './suite.js';
import { chatOf, isChat } from './chat-entry.js';

const VERSION = 3;
const DEFAULT_CHUNK = 1024 * 1024;
const MAX_CHUNK = 16 * 1024 * 1024;
const MAX_CHUNKS = 16384;
const MAX_LENGTH = MAX_CHUNK * MAX_CHUNKS;
const MANIFEST_MAX_BYTES = 3 * 1024 * 1024;
const BLOB_MAX_BYTES = 4 * 1024 * 1024 + 64 * 1024;
const HEADER_MAX_BYTES = 1024;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const EMPTY = new Uint8Array(0);
const ENTRY = /^[0-9a-f]{128}$/;
const MANIFEST_NAMES = ['v', 'length', 'chunkSize', 'chunks'];
const SEALED_NAMES = ['v', 'iv', 'ct'];

const isSealedScope = (scope) =>
  !isChat(scope) || chatOf(scope).mode === 'closed';

const blobIdOf = async (bytes) => hex(await sha256(bytes));

const plainHashOf = async (bytes) => hex(await hash('file-plain', bytes));

const chunkSizeOf = (length) => {
  const parts = Math.ceil(length / MAX_CHUNKS / DEFAULT_CHUNK);
  return Math.max(DEFAULT_CHUNK, parts * DEFAULT_CHUNK);
};

const chunkCount = (length, chunkSize) => Math.ceil(length / chunkSize);

const chunkLength = (manifest, index) => {
  const { length, chunkSize } = manifest;
  const last = chunkCount(length, chunkSize) - 1;
  if (!isCount(index, last)) fail('file/chunk-index');
  return index < last ? chunkSize : length - index * chunkSize;
};

const isEntry = (entry) => typeof entry === 'string' && ENTRY.test(entry);

const validateManifest = (manifest) => {
  if (!hasExactKeys(manifest, MANIFEST_NAMES)) fail('file/manifest-fields');
  if (manifest.v !== VERSION) fail('file/manifest-version');
  const { length, chunkSize, chunks } = manifest;
  if (!isCount(length, MAX_LENGTH)) fail('file/manifest-length');
  if (chunkSize !== chunkSizeOf(length)) fail('file/manifest-chunk-size');
  const count = chunkCount(length, chunkSize);
  const isList = Array.isArray(chunks) && chunks.length === count;
  if (!isList || !chunks.every(isEntry)) fail('file/manifest-chunks');
  return manifest;
};

const entryOf = (manifest, index) => {
  const entry = manifest.chunks[index];
  if (entry === undefined) fail('file/chunk-index');
  return { id: entry.slice(0, 64), plain: entry.slice(64) };
};

const chunkIdsOf = (manifest) =>
  manifest.chunks.map((entry) => entry.slice(0, 64));

const createManifest = ({ length, chunks }) =>
  validateManifest({
    v: VERSION,
    length,
    chunkSize: chunkSizeOf(length),
    chunks: chunks.map((chunk) => chunk.id + chunk.plain),
  });

const newFileKey = () => randomBytes(KEY_BYTES);

const checkFileKey = (fileKey) => {
  const isKey = fileKey instanceof Uint8Array && fileKey.length === KEY_BYTES;
  if (!isKey) fail('file/no-key');
  return fileKey;
};

const readFileKey = (text) => {
  if (text === '') return null;
  if (!isB64u(text, KEY_BYTES)) fail('file/key');
  return unb64u(text, KEY_BYTES);
};

const fileKeyText = (fileKey) => (fileKey ? b64u(checkFileKey(fileKey)) : '');

const deriveKey = async (contentKey, salt, purpose, header) => {
  const aad = await hashBody(purpose, header, HEADER_MAX_BYTES);
  const info = concat(prefix(`${purpose}-key`), aad);
  const okm = await hkdf(contentKey, salt, info, 44);
  return { key: okm.slice(0, 32), nonce: okm.slice(32, 44), aad };
};

const blobKeys = async (fileKey, purpose) => {
  const info = prefix(`${purpose}-key`);
  const okm = await hkdf(checkFileKey(fileKey), EMPTY, info, 64);
  return { key: okm.slice(0, 32), mac: okm.slice(32, 64) };
};

const ivOf = async (mac, plaintext) =>
  (await hmac(mac, plaintext)).slice(0, IV_BYTES);

const sealBlob = async (fileKey, purpose, plaintext) => {
  const { key, mac } = await blobKeys(fileKey, purpose);
  const iv = await ivOf(mac, plaintext);
  const ct = await aesSeal(key, iv, plaintext, prefix(purpose));
  return canonicalText({ v: VERSION, iv: b64u(iv), ct: b64u(ct) });
};

const openBlob = async (fileKey, purpose, record, code) => {
  if (!hasExactKeys(record, SEALED_NAMES)) fail('file/blob-fields');
  if (record.v !== VERSION) fail('file/manifest-version');
  const isFields = isB64u(record.iv, IV_BYTES) && isB64u(record.ct);
  if (!isFields) fail('file/blob-fields');
  const { key, mac } = await blobKeys(fileKey, purpose);
  const iv = unb64u(record.iv, IV_BYTES);
  const sealed = unb64u(record.ct);
  if (sealed.length < TAG_BYTES) fail(code);
  let plaintext = null;
  try {
    plaintext = await aesOpen(key, iv, sealed, prefix(purpose));
  } catch {
    fail(code);
  }
  const check = await ivOf(mac, plaintext);
  if (b64u(check) !== record.iv) fail(code);
  return plaintext;
};

const readBlob = async (text, id) => {
  const isText = typeof text === 'string' && text.length <= BLOB_MAX_BYTES;
  if (!isText) fail('file/manifest-size');
  const actual = await blobIdOf(utf8(text));
  if (id !== undefined && id !== actual) fail('file/manifest-id');
  return { record: parseCanonical(text, BLOB_MAX_BYTES), id: actual };
};

const sealManifest = async ({ fileKey = null, manifest }) => {
  validateManifest(manifest);
  const plaintext = canonical(manifest, MANIFEST_MAX_BYTES);
  const text = fileKey
    ? await sealBlob(fileKey, 'file-manifest', plaintext)
    : canonicalText(manifest);
  if (text.length > BLOB_MAX_BYTES) fail('file/manifest-size');
  return { text, id: await blobIdOf(utf8(text)) };
};

const openManifest = async ({ fileKey = null, text, id }) => {
  const read = await readBlob(text, id);
  const { record } = read;
  const isSealed = Object.hasOwn(record ?? {}, 'ct');
  if (isSealed && !fileKey) fail('file/no-key');
  if (!isSealed && fileKey) fail('file/blob-fields');
  if (!isSealed) return { manifest: validateManifest(record), id: read.id };
  const code = 'file/manifest-decrypt';
  const plaintext = await openBlob(fileKey, 'file-manifest', record, code);
  const manifest = validateManifest(parseCanonical(plaintext, BLOB_MAX_BYTES));
  return { manifest, id: read.id };
};

const manifestProof = async (fileKey, text) => {
  if (!fileKey) return null;
  const { key } = await blobKeys(fileKey, 'file-manifest');
  const seal = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, [
    'encrypt',
  ]);
  return { seal, iv: JSON.parse(text).iv };
};

const storedManifest = async (manifest, proof) => {
  const bytes = canonical(validateManifest(manifest), MANIFEST_MAX_BYTES);
  if (!proof) return bytes;
  const { iv, seal } = proof;
  const params = {
    name: 'AES-GCM',
    iv: unb64u(iv, IV_BYTES),
    additionalData: prefix('file-manifest'),
  };
  const sealed = await crypto.subtle.encrypt(params, seal, bytes);
  const ct = b64u(new Uint8Array(sealed));
  return utf8(canonicalText({ v: VERSION, iv, ct }));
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

export { VERSION, DEFAULT_CHUNK, MAX_CHUNK, MAX_CHUNKS, MAX_LENGTH };
export { TAG_BYTES, KEY_BYTES, EMPTY };
export { blobIdOf, plainHashOf, chunkSizeOf, chunkLength, validateManifest };
export { entryOf, chunkIdsOf, createManifest, deriveKey, rangeOf };
export { isSealedScope };
export { newFileKey, checkFileKey, readFileKey, fileKeyText };
export { sealBlob, openBlob, readBlob, sealManifest, openManifest };
export { manifestProof, storedManifest };
