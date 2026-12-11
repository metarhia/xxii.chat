import {
  binaryNamespace,
  draftKey,
  readBytes,
  readRange,
} from './binary-io.js';
import { withDraft, writeBytes } from './binary-io.js';
import { fail, utf8 } from './canonical.js';
import { blobIdOf } from './file-manifest.js';
import { isBlobId } from './file-operation.js';
import { sha256Hex } from './hash.js';
import { isUserId } from './ids.js';
import { createProtectedFileCache } from './protected-file-cache.js';
import { involves, parseScope } from './scopes.js';
import { findProductRecord, productData, productId } from './storage-schema.js';

const ENTITY = 'protected-manifest';
const MAX_MANIFEST = 4 * 1024 * 1024 + 64 * 1024;
const MAX_READS = 8;

const validSize = (size) =>
  Number.isSafeInteger(size) && size > 0 && size <= MAX_MANIFEST;

const createProtectedFileManifests = ({ storage, scope, userId, signal }) => {
  if (!isUserId(userId) || !involves(parseScope(scope), userId)) {
    fail('file/manifest-owner');
  }
  const bucket = sha256Hex(utf8(JSON.stringify([userId, scope])));
  const storageScope = async () => `local:${ENTITY}:${await bucket}`;
  const { binary } = storage;
  const cached = new Map();
  const reading = new Map();
  let readers = 0;

  const find = async (id) =>
    findProductRecord(storage, id, {
      entity: ENTITY,
      scope: await storageScope(),
    });

  const metadata = async ({ id, data }) => {
    const { at, binary: ref } = data;
    const namespace = await binaryNamespace(await storageScope());
    if (
      !isBlobId(id) ||
      !Number.isSafeInteger(at) ||
      at < 0 ||
      ref?.namespace !== namespace ||
      !isBlobId(ref.digest) ||
      !validSize(ref.size)
    ) {
      fail('file/manifest-cache');
    }
    return { at, ref };
  };

  const clearPending = async (id, ref) => {
    const scope = await storageScope();
    await withDraft(
      binary,
      scope,
      id,
      async (draft) => {
        const progress = await draft.progress();
        if (progress.confirmed !== ref.size) return;
        await draft.seal({
          signal,
          authorize: ({ digest, size }) =>
            digest === ref.digest && size === ref.size,
        });
      },
      { existing: true, signal },
    );
  };

  const forget = async (record, candidates) => {
    const { ref } = await metadata(record);
    const { id, recordId, scope, revision } = record;
    const removed = await storage.evict(recordId, {
      entity: ENTITY,
      scope,
      revision,
      signal,
    });
    if (removed === false) fail('file/manifest-cache');
    cached.delete(id);
    await clearPending(id, ref);
    if (candidates) {
      const digests = candidates.get(ref.namespace) ?? new Set();
      digests.add(ref.digest);
      candidates.set(ref.namespace, digests);
    }
  };

  const recover = async (record) => {
    const { at, ref } = await metadata(record);
    await clearPending(record.id, ref);
    if (await binary.has(ref)) cached.set(record.id, at);
    else await forget(record);
  };

  const { open, serial, flush, ready } = createProtectedFileCache({
    storage,
    entity: ENTITY,
    storageScope,
    cache: cached,
    recover,
    signal,
    busy: 'file/manifest-busy',
  });

  const has = (id) => ready() && cached.has(id);

  const read = async (id) => {
    if (!isBlobId(id)) fail('file/blob-id');
    await open();
    if (!has(id)) return null;
    if (readers >= MAX_READS) fail('file/manifest-busy');
    readers++;
    reading.set(id, (reading.get(id) ?? 0) + 1);
    let record = null;
    let invalid = false;
    try {
      record = await find(id);
      if (!record) {
        cached.delete(id);
        return null;
      }
      const { ref } = await metadata(record);
      const source = readRange(binary, ref, { length: ref.size, signal });
      const result = await readBytes(source, ref.size);
      const digest = await blobIdOf(result);
      signal?.throwIfAborted();
      if (digest === id) return result;
      invalid = true;
      return null;
    } catch (error) {
      if (error.code !== 'BINARY_MISSING') throw error;
      invalid = true;
      return null;
    } finally {
      readers--;
      const count = reading.get(id) - 1;
      if (count === 0) reading.delete(id);
      else reading.set(id, count);
      if (invalid && record) {
        await serial(async () => {
          const current = await find(id);
          if (current?.revision === record.revision && !reading.has(id)) {
            await forget(current);
          }
        });
      }
    }
  };

  const put = (id, value) => {
    if (!(value instanceof Uint8Array) || !validSize(value.length)) {
      fail('file/manifest-size');
    }
    if (!isBlobId(id)) fail('file/blob-id');
    const bytes = value.slice();
    return serial(async () => {
      const actual = await blobIdOf(bytes);
      if (actual !== id) fail('file/blob-id');
      const at = Date.now();
      const scope = await storageScope();
      const current = await find(id);
      const options = { entity: ENTITY, scope, sync: 'local', signal };
      if (current) {
        await metadata(current);
        if (!cached.has(id)) fail('file/manifest-cache');
        const revision = await storage.update(
          current.recordId,
          { at },
          {
            ...options,
            revision: current.revision,
          },
        );
        if (revision === false) fail('file/manifest-cache');
      } else {
        const recordId = await productId(ENTITY, scope, id);
        const expected = await sha256Hex(bytes);
        await withDraft(
          binary,
          scope,
          id,
          async (draft) => {
            const progress = await draft.progress();
            if (progress.confirmed < bytes.length) {
              await writeBytes(draft, bytes, 0, { signal, overwrite: true });
            }
            await draft.seal({
              signal,
              authorize: ({ digest, size }) =>
                digest === expected && size === bytes.length,
              published: (ref) =>
                storage.insert(productData(id, { at, binary: ref }), {
                  ...options,
                  id: recordId,
                }),
            });
          },
          { size: bytes.length, signal },
        );
      }
      cached.set(id, at);
      return id;
    });
  };

  const remove = (id, candidates) =>
    serial(async () => {
      if (!isBlobId(id)) fail('file/blob-id');
      if (reading.has(id)) return false;
      const record = await find(id);
      if (reading.has(id)) return false;
      if (record) {
        const marked = candidates ?? new Map();
        await forget(record, marked);
        if (!candidates) {
          for (const [namespace, digests] of marked) {
            await storage.collectBinary(namespace, { digests, signal });
          }
        }
        return true;
      }
      return binary.discard(await draftKey(await storageScope(), id));
    });

  const ids = () => (ready() ? [...cached.keys()] : []);
  const stored = () => new Map(ids().map((id) => [id, { at: cached.get(id) }]));
  return {
    open,
    has,
    read,
    put,
    remove,
    ids,
    stored,
    count: () => ids().length,
    flush,
  };
};

export { createProtectedFileManifests };
