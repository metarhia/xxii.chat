import { fail, utf8 } from './canonical.js';
import {
  binaryReadRule,
  readFile,
  readOptions,
  withFile,
} from './binary-io.js';
import {
  MAX_CHUNK,
  chunkLength,
  entryOf,
  plainHashOf,
  validateManifest,
} from './file-manifest.js';
import { isBlobId } from './file-operation.js';
import { Permissions } from './globalstorage.js';
import { sha256Hex } from './hash.js';
import { isRandomId, isUserId } from './ids.js';
import { involves, parseScope } from './scopes.js';

const ENTITY = 'protected-binary';
const PAGE = 64;
const MAX_QUEUE = 16;
const APPEND_BLOCK = 4 * 1024 * 1024;
const TRANSFER = /^body-[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

const digestOf = (parts) => sha256Hex(utf8(JSON.stringify(parts)));

const isOffset = (value) => Number.isSafeInteger(value) && value >= 0;

const isDraft = (id) =>
  isBlobId(id) || isRandomId(id) || (typeof id === 'string' && UUID.test(id));

const signalOf = (left, right) => {
  if (left && right) return AbortSignal.any([left, right]);
  return left ?? right;
};

const sameManifest = (metadata, manifest) =>
  metadata.length === manifest.length &&
  metadata.root === manifest.root &&
  metadata.fileId === manifest.fileId &&
  metadata.rev === manifest.rev;

const verifyPending = async (replica, transfer, manifest, signal) => {
  if (manifest.length === 0) return;
  let index = 0;
  let used = 0;
  let chunk = new Uint8Array(chunkLength(manifest, index));
  const range = { offset: 0, length: manifest.length, signal };
  for await (const block of readFile(
    replica.binary,
    { id: transfer, signal },
    range,
  )) {
    signal?.throwIfAborted();
    let start = 0;
    while (start < block.length) {
      if (index === manifest.chunks.length) fail('file/body-length');
      const count = Math.min(block.length - start, chunk.length - used);
      chunk.set(block.subarray(start, start + count), used);
      used += count;
      start += count;
      if (used < chunk.length) continue;
      const digest = await plainHashOf(chunk);
      if (digest !== entryOf(manifest, index).plain) fail('file/chunk-plain');
      index++;
      used = 0;
      if (index < manifest.chunks.length) {
        chunk = new Uint8Array(chunkLength(manifest, index));
      }
    }
  }
  if (index !== manifest.chunks.length) fail('file/body-length');
};

const createProtectedFileBodies = ({ replica, scope, userId, signal }) => {
  if (!isUserId(userId) || !involves(parseScope(scope), userId)) {
    fail('file/body-owner');
  }
  const bucket = digestOf(['xxii-protected-file-bodies-v1', userId, scope]);
  const available = new Set();
  const readers = new Map();
  let opening = null;
  let hydrated = false;
  let queued = 0;
  let tail = Promise.resolve();

  const storageScope = async () => `local:${ENTITY}:${await bucket}`;

  const namespace = async () => `${ENTITY}-${await bucket}`;

  const recordId = async (id) =>
    `protected-body:${await digestOf([await bucket, id])}`;

  const transferId = async (id) => {
    if (!isDraft(id)) fail('file/body-id');
    return `body-${await digestOf([await bucket, id])}`;
  };

  const metaOf = async (record, expected) => {
    const { data } = record ?? {};
    const localScope = await storageScope();
    if (
      !record ||
      record.deleted ||
      record.entity !== ENTITY ||
      record.scope !== localScope ||
      !isBlobId(data?.manifest) ||
      (expected !== undefined && expected !== data.manifest) ||
      !isBlobId(data.root) ||
      !isRandomId(data.fileId) ||
      !isOffset(data.rev) ||
      !isOffset(data.length) ||
      typeof data.transfer !== 'string' ||
      !TRANSFER.test(data.transfer)
    ) {
      fail('file/body-record');
    }
    const id = await recordId(data.manifest);
    if (id !== record.id) fail('file/body-record');
    const { binary } = data;
    const localNamespace = await namespace();
    if (
      binary !== undefined &&
      ((binary?.namespace !== localNamespace &&
        (typeof data.sourceNamespace !== 'string' ||
          binary?.namespace !== data.sourceNamespace)) ||
        binary.size !== data.length ||
        !isBlobId(binary.digest))
    ) {
      fail('file/body-record');
    }
    return data;
  };

  const find = async (id) => {
    const record = await replica.read(await recordId(id));
    if (!record) return null;
    const metadata = await metaOf(record, id);
    return { record, metadata };
  };

  const checkProgress = async (progress, transfer) => {
    const localNamespace = await namespace();
    if (
      !progress ||
      progress.id !== transfer ||
      progress.namespace !== localNamespace ||
      !isOffset(progress.size) ||
      (!progress.sealed && progress.manifest !== null) ||
      (progress.sealed &&
        (progress.manifest?.size !== progress.size ||
          !isBlobId(progress.manifest.digest)))
    ) {
      fail('file/body-transfer');
    }
    return progress;
  };

  const resume = async (transfer) => {
    const progress = await withFile(
      replica.binary,
      { id: transfer, signal },
      (file) => file.progress(),
    );
    return progress ? checkProgress(progress, transfer) : null;
  };

  const publish = async (record, metadata, progress) => {
    if (
      !progress ||
      progress.id !== metadata.transfer ||
      progress.size !== metadata.length
    ) {
      fail('file/body-length');
    }
    const fields = { ...metadata };
    delete fields.binary;
    const result = await withFile(
      replica.binary,
      { id: progress.id, signal },
      async (file) => {
        const sealed = await file.seal({ signal });
        if (sealed.size !== metadata.length) fail('file/body-length');
        return replica.binary.publish(
          file,
          {
            entity: ENTITY,
            id: record.id,
            fields,
            scope: record.scope,
            sync: false,
            expectedRevision: record.revision,
          },
          { signal },
        );
      },
    );
    await metaOf(result, metadata.manifest);
    available.add(metadata.manifest);
    return metadata.length;
  };

  const removeReference = async (record) => {
    await replica.mutate([
      {
        op: 'evict-state',
        entity: ENTITY,
        id: record.id,
        scope: record.scope,
        sync: false,
        expectedRevision: record.revision,
      },
    ]);
  };

  const recover = async (record, metadata) => {
    signal?.throwIfAborted();
    if (metadata.binary === undefined) {
      const progress = await resume(metadata.transfer);
      if (!progress || progress.size !== metadata.length) {
        await removeReference(record);
        return;
      }
      await publish(record, metadata, progress);
      return;
    }
    const id = metadata.manifest;
    try {
      await withFile(replica.binary, readOptions(record, signal), (file) =>
        file.manifest(),
      );
    } catch (error) {
      if (error?.message !== 'Sealed binary file is missing') throw error;
      await removeReference(record);
      return;
    }
    const pending = await resume(metadata.transfer);
    if (pending?.sealed && pending.manifest.digest === metadata.binary.digest) {
      await publish(record, metadata, pending);
    } else {
      available.add(id);
    }
  };

  const hydrate = async () => {
    available.clear();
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
        await recover(record, await metaOf(record));
      }
      if (page.records.length < PAGE) break;
      after = page.records.at(-1).id;
    }
  };

  const open = () => {
    signal?.throwIfAborted();
    opening ??= hydrate()
      .then(() => {
        hydrated = true;
      })
      .catch((error) => {
        available.clear();
        opening = null;
        throw error;
      });
    return opening;
  };

  const serial = (operation) => {
    if (queued >= MAX_QUEUE) fail('file/body-busy');
    queued++;
    const work = tail
      .then(open)
      .then(() => {
        signal?.throwIfAborted();
        return operation();
      })
      .finally(() => queued--);
    tail = work.catch(() => {});
    return work;
  };

  const begin = (id) =>
    serial(async () => {
      if (isBlobId(id)) {
        const current = await find(id);
        if (current?.metadata.binary) return current.metadata.length;
      }
      const transfer = await transferId(id);
      const existing = await resume(transfer);
      if (existing) return existing.size;
      const progress = await withFile(
        replica.binary,
        {
          id: transfer,
          namespace: await namespace(),
          signal,
        },
        (file) => file.progress(),
      );
      await checkProgress(progress, transfer);
      return progress.size;
    });

  const append = (id, bytes, { offset } = {}) =>
    serial(async () => {
      if (
        !(bytes instanceof Uint8Array) ||
        bytes.length > MAX_CHUNK ||
        (offset !== undefined && !isOffset(offset))
      ) {
        fail('file/body-range');
      }
      const transfer = await transferId(id);
      const progress = await resume(transfer);
      if (!progress || progress.sealed) fail('file/body-transfer');
      const size = progress.size;
      const start = offset ?? size;
      if (start > size || !isOffset(start + bytes.length)) {
        fail('file/body-range');
      }
      return withFile(
        replica.binary,
        { id: transfer, signal },
        async (file) => {
          let next = size;
          for (let index = 0; index < bytes.length; index += APPEND_BLOCK) {
            const piece = bytes.subarray(index, index + APPEND_BLOCK);
            next = await file.write(piece, start + index, { signal });
          }
          return next;
        },
      );
    });

  const complete = (draft, manifest, { id = draft } = {}) =>
    serial(async () => {
      const transfer = await transferId(draft);
      if (
        !isBlobId(id) ||
        manifest?.scope !== scope ||
        manifest.state !== 'final'
      ) {
        fail('file/body-manifest');
      }
      await validateManifest(manifest);
      const current = await find(id);
      if (current) {
        const { record, metadata } = current;
        if (!sameManifest(metadata, manifest)) fail('file/body-manifest');
        if (metadata.binary === undefined) {
          const progress = await resume(metadata.transfer);
          await publish(record, metadata, progress);
        }
        return metadata.length;
      }
      const progress = await resume(transfer);
      if (!progress || progress.sealed || progress.size !== manifest.length) {
        fail('file/body-length');
      }
      await verifyPending(replica, transfer, manifest, signal);
      signal?.throwIfAborted();
      const metadata = {
        manifest: id,
        length: manifest.length,
        root: manifest.root,
        fileId: manifest.fileId,
        rev: manifest.rev,
        transfer,
      };
      const record = await replica.assign(
        ENTITY,
        await recordId(id),
        metadata,
        { scope: await storageScope(), sync: false },
      );
      return publish(record, metadata, progress);
    });

  const has = (id) =>
    hydrated && !signal?.aborted && isBlobId(id) && available.has(id);

  const link = (id, manifest, source) =>
    serial(async () => {
      if (
        !isBlobId(id) ||
        manifest?.scope !== scope ||
        manifest.state !== 'final'
      ) {
        fail('file/body-manifest');
      }
      await validateManifest(manifest);
      const current = await find(id);
      if (current) {
        if (
          !sameManifest(current.metadata, manifest) ||
          !current.metadata.binary
        ) {
          fail('file/body-manifest');
        }
        return current.metadata.length;
      }
      const fields = {
        manifest: id,
        length: manifest.length,
        root: manifest.root,
        fileId: manifest.fileId,
        rev: manifest.rev,
        transfer: await transferId(id),
        sourceNamespace: source.namespace,
      };
      const { record } = source;
      const binary = record.data.binary;
      if (
        binary?.namespace !== source.namespace ||
        binary.size !== manifest.length
      ) {
        fail('file/body-length');
      }
      const target = await recordId(id);
      const localScope = await storageScope();
      await source.check();
      const permissions = new Permissions(
        [
          binaryReadRule(record),
          {
            operations: ['write'],
            ids: [target],
            entities: [ENTITY],
            scopes: [localScope],
            namespaces: [source.namespace],
          },
        ],
        signalOf(signal, source.signal),
      );
      await replica.binary.link(
        record.id,
        {
          id: target,
          entity: ENTITY,
          scope: localScope,
          sync: false,
          expectedRevision: null,
          fields,
        },
        { permissions, expectedRevision: record.revision },
      );
      available.add(id);
      return manifest.length;
    });

  const read = async function* (id, start = 0, length, abort) {
    const reading = signalOf(signal, abort);
    reading?.throwIfAborted();
    if (
      !isBlobId(id) ||
      !isOffset(start) ||
      (length !== undefined && !isOffset(length))
    ) {
      fail('file/body-range');
    }
    await open();
    if (!has(id)) fail('file/unavailable');
    const active = readers.get(id) ?? 0;
    readers.set(id, active + 1);
    try {
      const found = await find(id);
      if (!found?.metadata.binary) fail('file/unavailable');
      yield* readFile(replica.binary, readOptions(found.record, reading), {
        offset: start,
        length,
        signal: reading,
      });
    } finally {
      const count = readers.get(id) - 1;
      if (count === 0) readers.delete(id);
      else readers.set(id, count);
    }
  };

  const evict = (id) =>
    serial(async () => {
      if (readers.has(id)) return false;
      const pending = await transferId(id);
      const current = isBlobId(id) ? await find(id) : null;
      if (current) {
        const { record, metadata } = current;
        if (readers.has(id)) return false;
        available.delete(id);
        await removeReference(record);
        const draft = await resume(metadata.transfer);
        if (
          draft &&
          (!metadata.binary ||
            draft.manifest?.digest === metadata.binary.digest)
        ) {
          await withFile(
            replica.binary,
            { id: metadata.transfer, signal },
            (file) => file.abort(),
          );
        }
        if (metadata.binary) {
          await replica.binary.discard(metadata.binary);
        }
        return true;
      }
      const progress = await resume(pending);
      if (!progress) return false;
      await withFile(replica.binary, { id: pending, signal }, (file) =>
        file.abort(),
      );
      return true;
    });

  return { begin, append, complete, link, has, read, evict, open };
};

export { createProtectedFileBodies };
