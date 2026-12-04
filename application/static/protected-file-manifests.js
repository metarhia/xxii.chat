import { readFile, withFile } from './binary-io.js';
import { fail, utf8 } from './canonical.js';
import { blobIdOf } from './file-manifest.js';
import { isBlobId } from './file-operation.js';
import { sha256Hex } from './hash.js';
import { isUserId } from './ids.js';
import { involves, parseScope } from './scopes.js';

const ENTITY = 'protected-manifest';
const MAX_MANIFEST = 4 * 1024 * 1024 + 64 * 1024;
const APPEND_BLOCK = 4 * 1024 * 1024;
const PAGE = 64;
const MAX_WRITES = 16;
const MAX_READS = 8;

const validSize = (size) =>
  Number.isSafeInteger(size) && size > 0 && size <= MAX_MANIFEST;

const digestOf = (value) => sha256Hex(utf8(JSON.stringify(value)));

const isMissing = (error) => error?.message === 'Sealed binary file is missing';

const createProtectedFileManifests = ({ replica, scope, userId, signal }) => {
  if (!isUserId(userId) || !involves(parseScope(scope), userId)) {
    fail('file/manifest-owner');
  }
  const bucket = digestOf(['xxii-protected-manifests-v1', userId, scope]);
  const cached = new Map();
  const reading = new Map();
  let opening = null;
  let hydrated = false;
  let readers = 0;
  let writers = 0;
  let queue = Promise.resolve();

  const storageScope = async () => `local:${ENTITY}:${await bucket}`;

  const namespace = async () => `${ENTITY}-${await bucket}`;

  const address = async (id) => {
    if (!isBlobId(id)) fail('file/blob-id');
    const digest = await digestOf([await bucket, id]);
    return { record: `${ENTITY}:${digest}`, transfer: `manifest-${digest}` };
  };

  const metadata = async (record, id) => {
    const { manifest, at, binary } = record?.data ?? {};
    const localScope = await storageScope();
    const localNamespace = await namespace();
    if (
      !record ||
      record.deleted ||
      record.scope !== localScope ||
      record.entity !== ENTITY ||
      !isBlobId(manifest) ||
      (id !== undefined && manifest !== id) ||
      !Number.isSafeInteger(at) ||
      at < 0 ||
      binary?.namespace !== localNamespace ||
      !isBlobId(binary.digest) ||
      !validSize(binary.size)
    ) {
      fail('file/manifest-cache');
    }
    const key = await address(manifest);
    if (key.record !== record.id) fail('file/manifest-cache');
    return { manifest, at, binary };
  };

  const authorize = (id) => async (record) => {
    await metadata(record, id);
    signal?.throwIfAborted();
    return true;
  };

  const clearPending = async (id, binary) => {
    const { transfer } = await address(id);
    await withFile(replica.binary, { id: transfer, signal }, async (file) => {
      const pending = await file.progress();
      if (
        pending.sealed &&
        pending.namespace === binary.namespace &&
        pending.manifest?.digest === binary.digest
      ) {
        await file.abort();
      }
    });
  };

  const forget = async (record) => {
    const { manifest, binary } = await metadata(record);
    cached.delete(manifest);
    await replica.mutate([
      {
        id: record.id,
        entity: ENTITY,
        scope: record.scope,
        op: 'evict-state',
        sync: false,
        expectedRevision: record.revision,
      },
    ]);
    await clearPending(manifest, binary);
    await replica.binary.discard(binary);
  };

  const hydrate = async () => {
    const scope = await storageScope();
    let after = '';
    for (;;) {
      signal?.throwIfAborted();
      const page = await replica.query({
        entity: ENTITY,
        scope,
        filters: after ? [{ field: 'id', op: 'gt', value: after }] : [],
        limit: PAGE,
      });
      for (const record of page.records) {
        const { manifest, at, binary } = await metadata(record);
        try {
          await clearPending(manifest, binary);
          await withFile(
            replica.binary,
            { record: record.id, authorize: authorize(manifest), signal },
            (file) => file.manifest(),
          );
          cached.set(manifest, at);
        } catch (error) {
          if (!isMissing(error)) throw error;
          await forget(record);
        }
      }
      if (page.records.length < PAGE) break;
      after = page.records.at(-1).id;
    }
    hydrated = true;
  };

  const open = () => {
    signal?.throwIfAborted();
    opening ??= hydrate().catch((error) => {
      cached.clear();
      opening = null;
      throw error;
    });
    return opening;
  };

  const serial = (operation) => {
    if (writers >= MAX_WRITES) fail('file/manifest-busy');
    writers++;
    const work = queue
      .then(open)
      .then(() => {
        signal?.throwIfAborted();
        return operation();
      })
      .finally(() => writers--);
    queue = work.catch(() => {});
    return work;
  };

  const has = (id) => hydrated && !signal?.aborted && cached.has(id);

  const read = async (id) => {
    const key = await address(id);
    await open();
    if (!has(id)) return null;
    if (readers >= MAX_READS) fail('file/manifest-busy');
    readers++;
    reading.set(id, (reading.get(id) ?? 0) + 1);
    let record = null;
    let invalid = false;
    try {
      record = await replica.read(key.record);
      if (!record) {
        cached.delete(id);
        return null;
      }
      const { binary } = await metadata(record, id);
      const result = new Uint8Array(binary.size);
      let filled = 0;
      const range = { offset: 0, length: result.length, signal };
      for await (const piece of readFile(
        replica.binary,
        { record: key.record, authorize: authorize(id), signal },
        range,
      )) {
        if (piece.length > result.length - filled) fail('file/manifest-size');
        result.set(piece, filled);
        filled += piece.length;
      }
      signal?.throwIfAborted();
      const digest = await blobIdOf(result);
      signal?.throwIfAborted();
      if (filled === result.length && digest === id) return result;
      invalid = true;
      return null;
    } catch (error) {
      if (!isMissing(error)) throw error;
      invalid = true;
      return null;
    } finally {
      readers--;
      const count = reading.get(id) - 1;
      if (count === 0) reading.delete(id);
      else reading.set(id, count);
      if (invalid && record) {
        await serial(async () => {
          const current = await replica.read(key.record);
          if (current?.revision === record.revision && !reading.has(id)) {
            await forget(current);
          }
        });
      }
    }
  };

  const stage = async (file, key, bytes, scope) => {
    const progress = await file.progress();
    if (
      progress.id !== key.transfer ||
      progress.namespace !== scope ||
      progress.size > bytes.length ||
      (!progress.sealed && progress.manifest !== null) ||
      (progress.sealed && progress.size !== bytes.length)
    ) {
      fail('file/manifest-cache');
    }
    if (progress.sealed) return;
    for (let offset = 0; offset < bytes.length; offset += APPEND_BLOCK) {
      const piece = bytes.subarray(offset, offset + APPEND_BLOCK);
      await file.write(piece, offset, { signal });
    }
  };

  const put = (id, value) => {
    if (!(value instanceof Uint8Array) || !validSize(value.length)) {
      fail('file/manifest-size');
    }
    if (!isBlobId(id)) fail('file/blob-id');
    const bytes = value.slice();
    return serial(async () => {
      const digest = await blobIdOf(bytes);
      if (digest !== id) fail('file/blob-id');
      const key = await address(id);
      const at = Date.now();
      const current = await replica.read(key.record);
      const localScope = await storageScope();
      if (current) {
        await metadata(current, id);
        if (!cached.has(id)) fail('file/manifest-cache');
        await replica.assign(
          ENTITY,
          key.record,
          { at },
          {
            scope: localScope,
            sync: false,
            expectedRevision: current.revision,
          },
        );
      } else {
        const scope = await namespace();
        const record = await withFile(
          replica.binary,
          { id: key.transfer, namespace: scope, signal },
          async (file) => {
            await stage(file, key, bytes, scope);
            return replica.binary.publish(
              file,
              {
                id: key.record,
                entity: ENTITY,
                scope: localScope,
                sync: false,
                fields: { manifest: id, at },
              },
              { signal },
            );
          },
        );
        const { binary } = await metadata(record, id);
        if (binary.size !== bytes.length) fail('file/manifest-size');
      }
      cached.set(id, at);
      return id;
    });
  };

  const remove = (id) =>
    serial(async () => {
      const key = await address(id);
      if (reading.has(id)) return false;
      const record = await replica.read(key.record);
      if (reading.has(id)) return false;
      if (record) {
        await forget(record);
        return true;
      }
      const scope = await namespace();
      const removed = await withFile(
        replica.binary,
        { id: key.transfer, signal },
        async (file) => {
          const pending = await file.progress();
          if (pending.namespace !== scope) fail('file/manifest-cache');
          await file.abort();
          return true;
        },
      );
      return removed === true;
    });

  const ids = () => (hydrated && !signal?.aborted ? [...cached.keys()] : []);

  const stored = () => new Map(ids().map((id) => [id, { at: cached.get(id) }]));

  return {
    open,
    has,
    read,
    put,
    remove,
    ids,
    stored,
    count: () => (hydrated && !signal?.aborted ? cached.size : 0),
    flush: () => queue,
  };
};

export { createProtectedFileManifests };
