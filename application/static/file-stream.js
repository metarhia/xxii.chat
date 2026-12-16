import { fail, b64u } from './canonical.js';
import { randomBytes } from './suite.js';
import { randomId } from './ids.js';
import {
  DEFAULT_CHUNK,
  MIN_CHUNK,
  MAX_CHUNK,
  MAX_CHUNKS,
  createManifest,
  entryOf,
  rangeOf,
} from './file-manifest.js';
import { sealChunk, openChunk } from './file-chunks.js';

const SALT_BYTES = 16;
const DEFAULT_AHEAD = 2;

const pieces = async function* (source) {
  const isIterable =
    Symbol.asyncIterator in source || Symbol.iterator in source;
  if (isIterable) {
    yield* source;
    return;
  }
  const reader = source.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    reader.releaseLock();
  }
};

const chunksOf = async function* (source, size) {
  let buffer = new Uint8Array(size);
  let filled = 0;
  for await (const piece of pieces(source)) {
    if (!(piece instanceof Uint8Array)) fail('file/source');
    let at = 0;
    while (at < piece.length) {
      const take = Math.min(size - filled, piece.length - at);
      buffer.set(piece.subarray(at, at + take), filled);
      filled += take;
      at += take;
      if (filled === size) {
        const full = buffer;
        buffer = new Uint8Array(size);
        filled = 0;
        yield full;
      }
    }
  }
  if (filled > 0) yield buffer.subarray(0, filled);
};

const createFileWriter = (options) => {
  const { keyring, scope, owner, media } = options;
  const { chunkSize = DEFAULT_CHUNK, rev = 0, parent = null } = options;
  const isSize = Number.isSafeInteger(chunkSize);
  if (!isSize || chunkSize < MIN_CHUNK || chunkSize > MAX_CHUNK) {
    fail('file/manifest-chunk-size');
  }
  const ref = options.ref ?? keyring.latest(scope, owner);
  if (ref === null) fail('file/no-key');
  const key = { owner: ref.owner, epoch: ref.epoch, keyId: ref.keyId };
  const fileId = options.fileId ?? randomId();
  const salt = options.salt ?? randomBytes(SALT_BYTES);
  const file = { scope, key, fileId, salt: b64u(salt) };
  const entries = [];
  let length = 0;
  let state = 'new';

  const write = async function* (source) {
    if (state !== 'new') fail('file/writer-state');
    state = 'writing';
    try {
      for await (const plaintext of chunksOf(source, chunkSize)) {
        if (entries.length >= MAX_CHUNKS) fail('file/too-large');
        const index = entries.length;
        const sealed = await sealChunk({ keyring, file, index, plaintext });
        entries.push({ id: sealed.id, plain: sealed.plain });
        length += sealed.length;
        yield sealed;
      }
    } catch (error) {
      state = 'failed';
      throw error;
    }
    state = 'written';
  };

  const finish = async (extra = {}) => {
    if (state !== 'written') fail('file/writer-state');
    state = 'finished';
    const { at } = extra;
    return createManifest({
      scope,
      key,
      fileId,
      rev,
      parent,
      at,
      salt,
      length,
      chunkSize,
      media,
      chunks: entries,
    });
  };

  return { fileId, key, write, finish, count: () => entries.length };
};

const readFile = async function* (options) {
  const { keyring, manifest, fetch, signal, ahead = DEFAULT_AHEAD } = options;
  const start = options.start ?? 0;
  const end = options.end ?? manifest.length;
  const parts = rangeOf(manifest, start, end);
  const queue = [];
  let next = 0;

  const launch = ({ index, from, to }) => {
    const { id } = entryOf(manifest, index);
    const run = async () => {
      const bytes = await fetch(index, id);
      const args = { keyring, manifest, index, bytes };
      return (await openChunk(args)).subarray(from, to);
    };
    const promise = run();
    promise.catch(() => {});
    return promise;
  };

  const fill = () => {
    while (queue.length <= ahead && next < parts.length) {
      queue.push(launch(parts[next++]));
    }
  };

  fill();
  while (queue.length > 0) {
    signal?.throwIfAborted();
    const part = await queue.shift();
    fill();
    yield part;
  }
};

export { chunksOf, createFileWriter, readFile };
