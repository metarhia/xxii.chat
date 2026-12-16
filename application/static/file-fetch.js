import { fail } from './canonical.js';
import { entryOf, blobIdOf } from './file-manifest.js';
import { verifyBlob } from './file-chunks.js';

const BAN_LIMIT = 4096;
const ACTIVE_LIMIT = 4;
let active = 0;

const VERIFY_CODES = new Set(['file/blob-id', 'file/not-found']);

const isBusy = (error) => error?.code === 'file/busy' || error?.status === 429;

const isVerify = (error) =>
  typeof error?.code === 'string' &&
  (error.code.startsWith('file/chunk-') || VERIFY_CODES.has(error.code));

const sorted = (sources) =>
  sources
    .filter((source) => source.kind !== 'local' && source.authorized !== false)
    .sort((a, b) => a.cost - b.cost);

const createFetcher = (options) => {
  const { blobs, sources, limits } = options;
  const { report = () => {} } = options;
  const banned = new Map();
  const reading = new Map();

  const isBanned = (source, id) => banned.get(id)?.has(source.id) ?? false;

  const ban = (source, id) => {
    if (!banned.has(id)) {
      if (banned.size >= BAN_LIMIT) banned.delete(banned.keys().next().value);
      banned.set(id, new Set());
    }
    banned.get(id).add(source.id);
    source.forget?.(id);
  };

  const take = async (source, id, signal) => {
    const pending = reading.get(source.id) ?? 0;
    if (active >= ACTIVE_LIMIT || pending >= limits().perSource) {
      fail('file/busy');
    }
    signal?.throwIfAborted();
    active++;
    reading.set(source.id, pending + 1);
    try {
      const bytes = await source.get(id, signal);
      signal?.throwIfAborted();
      return bytes;
    } finally {
      active--;
      const remaining = reading.get(source.id) - 1;
      if (remaining === 0) reading.delete(source.id);
      else reading.set(source.id, remaining);
    }
  };

  const chunk = async (manifest, index, signal) => {
    const { id } = entryOf(manifest, index);
    const kept = await blobs.read(id);
    if (kept !== null) {
      await verifyBlob(manifest, index, kept);
      return kept;
    }
    let busy = false;
    for (const source of sorted(sources())) {
      signal?.throwIfAborted();
      if (source.has(id) === false || isBanned(source, id)) continue;
      try {
        const bytes = await take(source, id, signal);
        if (!(bytes instanceof Uint8Array)) fail('file/not-found');
        await verifyBlob(manifest, index, bytes);
        return bytes;
      } catch (error) {
        signal?.throwIfAborted();
        if (error?.code === 'file/quota') throw error;
        if (isBusy(error)) {
          busy = true;
          continue;
        }
        if (isVerify(error)) ban(source, id);
        else report(error);
      }
    }
    return fail(busy ? 'file/busy' : 'file/unavailable');
  };

  const manifestBytes = async (id, signal) => {
    const kept = await blobs.read(id);
    if (kept !== null) return kept;
    for (const source of sorted(sources())) {
      signal?.throwIfAborted();
      if (isBanned(source, id)) continue;
      try {
        await source.refresh([id]);
        if (source.has(id) === false) continue;
        const bytes = await take(source, id, signal);
        if (!(bytes instanceof Uint8Array)) continue;
        const actual = await blobIdOf(bytes);
        if (actual !== id) {
          ban(source, id);
          continue;
        }
        await blobs.put(id, bytes, { verify: false });
        return bytes;
      } catch (error) {
        signal?.throwIfAborted();
        if (error?.code === 'file/quota') throw error;
        if (!isBusy(error)) report(error);
      }
    }
    return null;
  };

  return {
    chunk,
    manifestBytes,
    unban: () => banned.clear(),
  };
};

export { createFetcher };
