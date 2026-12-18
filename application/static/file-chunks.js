import { fail } from './canonical.js';
import { aesSeal, aesOpen } from './suite.js';
import {
  VERSION,
  TAG_BYTES,
  EMPTY,
  blobIdOf,
  plainHashOf,
  chunkLength,
  checkFileKey,
  deriveKey,
  entryOf,
} from './file-manifest.js';

const deriveChunk = (fileKey, index, len, pt) => {
  const header = { v: VERSION, index, len, pt };
  return deriveKey(checkFileKey(fileKey), EMPTY, 'file-chunk', header);
};

const encrypt = async (fileKey, index, plaintext, pt) => {
  const derived = await deriveChunk(fileKey, index, plaintext.length, pt);
  const { key, nonce, aad } = derived;
  return aesSeal(key, nonce, plaintext, aad);
};

const sealChunk = async ({ fileKey = null, index, plaintext }) => {
  const pt = await plainHashOf(plaintext);
  const len = plaintext.length;
  const bytes = fileKey
    ? await encrypt(fileKey, index, plaintext, pt)
    : plaintext;
  return { index, bytes, id: await blobIdOf(bytes), plain: pt, length: len };
};

const verifyBlob = async (manifest, index, bytes, sealed) => {
  const len = chunkLength(manifest, index);
  if (!(bytes instanceof Uint8Array)) fail('file/chunk-length');
  const tag = sealed ? TAG_BYTES : 0;
  if (bytes.length !== len + tag) fail('file/chunk-length');
  const { id } = entryOf(manifest, index);
  const actual = await blobIdOf(bytes);
  if (actual !== id) fail('file/chunk-hash');
  return { id, length: len };
};

const openChunk = async ({ fileKey = null, manifest, index, bytes }) => {
  const sealed = fileKey !== null;
  const { length: len } = await verifyBlob(manifest, index, bytes, sealed);
  const { plain } = entryOf(manifest, index);
  let plaintext = bytes;
  if (sealed) {
    const derived = await deriveChunk(fileKey, index, len, plain);
    try {
      plaintext = await aesOpen(derived.key, derived.nonce, bytes, derived.aad);
    } catch {
      fail('file/chunk-decrypt');
    }
  }
  if (plaintext.length !== len) fail('file/chunk-decrypt');
  const actual = await plainHashOf(plaintext);
  if (actual !== plain) fail('file/chunk-plain');
  return plaintext;
};

export { sealChunk, verifyBlob, openChunk };
