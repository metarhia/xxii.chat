import { fail, unb64u } from './canonical.js';
import { aesSeal, aesOpen } from './suite.js';
import {
  VERSION,
  TAG_BYTES,
  blobIdOf,
  plainHashOf,
  chunkLength,
  contentKeyOf,
  deriveKey,
  entryOf,
} from './file-manifest.js';

const SALT_BYTES = 16;

const headerOf = (file, index, len, pt) => {
  const { scope, key, fileId } = file;
  const { owner, epoch: keyEpoch, keyId } = key;
  return { v: VERSION, scope, owner, fileId, keyEpoch, keyId, index, len, pt };
};

const deriveChunk = (file, contentKey, index, len, pt) => {
  const header = headerOf(file, index, len, pt);
  const salt = unb64u(file.salt, SALT_BYTES);
  return deriveKey(contentKey, salt, 'file-chunk', header);
};

const sealChunk = async ({ keyring, file, index, plaintext }) => {
  const contentKey = contentKeyOf(keyring, file.scope, file.key);
  const pt = await plainHashOf(plaintext);
  const len = plaintext.length;
  const derived = await deriveChunk(file, contentKey, index, len, pt);
  const { key, nonce, aad } = derived;
  const bytes = await aesSeal(key, nonce, plaintext, aad);
  return { index, bytes, id: await blobIdOf(bytes), plain: pt, length: len };
};

const verifyBlob = async (manifest, index, bytes) => {
  const len = chunkLength(manifest, index);
  if (!(bytes instanceof Uint8Array)) fail('file/chunk-length');
  if (bytes.length !== len + TAG_BYTES) fail('file/chunk-length');
  const { id } = entryOf(manifest, index);
  const actual = await blobIdOf(bytes);
  if (actual !== id) fail('file/chunk-hash');
  return { id, length: len };
};

const openChunk = async ({ keyring, manifest, index, bytes }) => {
  const { length: len } = await verifyBlob(manifest, index, bytes);
  const { plain } = entryOf(manifest, index);
  const contentKey = contentKeyOf(keyring, manifest.scope, manifest.key);
  const derived = await deriveChunk(manifest, contentKey, index, len, plain);
  let plaintext = null;
  try {
    plaintext = await aesOpen(derived.key, derived.nonce, bytes, derived.aad);
  } catch {
    fail('file/chunk-decrypt');
  }
  if (plaintext.length !== len) fail('file/chunk-decrypt');
  const actual = await plainHashOf(plaintext);
  if (actual !== plain) fail('file/chunk-plain');
  return plaintext;
};

export { sealChunk, verifyBlob, openChunk };
