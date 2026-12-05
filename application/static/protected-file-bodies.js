import { fail, utf8, isCount } from './canonical.js';
import {
  binaryNamespace,
  draftKey,
  readBlocks,
  readRange,
  withDraft,
} from './binary-io.js';
import {
  MAX_CHUNK,
  entryOf,
  plainHashOf,
  validateManifest,
} from './file-manifest.js';
import { isBlobId } from './file-operation.js';
import { serveMedia } from './globalstorage.js';
import { sha256Hex } from './hash.js';
import { isRandomId, isUserId } from './ids.js';
import { createProtectedFileCache } from './protected-file-cache.js';
import { involves, parseScope } from './scopes.js';
import { findProductRecord, productData, productId } from './storage-schema.js';

const ENTITY = 'protected-binary';
const TRANSFER = /^body-[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

const digestOf = (parts) => sha256Hex(utf8(JSON.stringify(parts)));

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

const verifyPending = async (file, manifest, signal) => {
  const { chunkSize, length } = manifest;
  if (length === 0) return;
  const blocks = readBlocks(file.stream(0, length, { signal }), length, {
    blockSize: chunkSize,
    check: () => signal?.throwIfAborted(),
    invalid: () => fail('file/body-length'),
  });
  let index = 0;
  for await (const block of blocks) {
    const digest = await plainHashOf(block);
    if (digest !== entryOf(manifest, index++).plain) fail('file/chunk-plain');
  }
};

const createProtectedFileBodies = ({ storage, scope, userId, signal }) => {
  if (!isUserId(userId) || !involves(parseScope(scope), userId)) {
    fail('file/body-owner');
  }
  const bucket = digestOf(['xxii-protected-file-bodies-v1', userId, scope]);
  const available = new Set();
  const readers = new Map();
  const binary = storage.binary;

  const storageScope = async () => `local:${ENTITY}:${await bucket}`;

  const namespace = async () =>
    `protected-${await binaryNamespace(await storageScope())}`;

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
      !isCount(data.rev) ||
      !isCount(data.length) ||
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
    const record = await findProductRecord(storage, await recordId(id), {
      entity: ENTITY,
      scope: await storageScope(),
    });
    if (!record) return null;
    const metadata = await metaOf(record, id);
    return { record, metadata };
  };

  const withPending = async (transfer, use, existing = true) =>
    withDraft(
      binary,
      await storageScope(),
      transfer,
      async (file) => {
        const progress = await file.progress();
        return use(file, progress);
      },
      { existing, signal, namespace: await namespace() },
    );

  const discard = async (id) =>
    binary.discard(
      await draftKey(await storageScope(), id, {
        namespace: await namespace(),
      }),
    );

  const set = async (id, fields, expected = null) => {
    const scope = await storageScope();
    const recordId = await productId(ENTITY, scope, id);
    const revision = await storage.set(recordId, productData(id, fields), {
      entity: ENTITY,
      scope,
      revision: expected,
      signal,
      sync: 'local',
    });
    if (!revision) fail('file/body-record');
    return { id, recordId, entity: ENTITY, scope, revision, data: fields };
  };

  const publish = async (record, metadata, file, progress) => {
    if (
      progress.length !== metadata.length ||
      progress.confirmed !== metadata.length
    ) {
      fail('file/body-length');
    }
    await file.seal({
      signal,
      authorize: (ref) => ref.size === metadata.length,
      published: (reference) =>
        set(record.id, { ...metadata, binary: reference }, record.revision),
    });
    available.add(metadata.manifest);
    return metadata.length;
  };

  const removeReference = async (record) => {
    await storage.delete(record.recordId, {
      entity: ENTITY,
      scope: record.scope,
      sync: 'local',
      revision: record.revision,
      signal,
    });
  };

  const recover = async (record) => {
    const metadata = await metaOf(record);
    signal?.throwIfAborted();
    const { binary, manifest: id, transfer } = metadata;
    if (binary === undefined) {
      const recovered = await withPending(transfer, (file, progress) =>
        progress.length === metadata.length
          ? publish(record, metadata, file, progress)
          : null,
      );
      if (recovered === null) await removeReference(record);
      return;
    }
    const present = await storage.binary.has(binary);
    if (!present) {
      await removeReference(record);
      return;
    }
    available.add(id);
  };

  const { open, serial, ready } = createProtectedFileCache({
    storage,
    entity: ENTITY,
    storageScope,
    cache: available,
    recover,
    signal,
    busy: 'file/body-busy',
  });

  const begin = (id) =>
    serial(async () => {
      if (isBlobId(id)) {
        const current = await find(id);
        if (current?.metadata.binary) return current.metadata.length;
      }
      const transfer = await transferId(id);
      return withPending(transfer, (file, progress) => progress.length, false);
    });

  const append = (id, bytes, { offset } = {}) =>
    serial(async () => {
      if (
        !(bytes instanceof Uint8Array) ||
        bytes.length > MAX_CHUNK ||
        (offset !== undefined && !isCount(offset))
      ) {
        fail('file/body-range');
      }
      const transfer = await transferId(id);
      const result = await withPending(transfer, async (file, { length }) => {
        if (file.manifest !== null) fail('file/body-transfer');
        const start = offset ?? length;
        if (start > length || !isCount(start + bytes.length)) {
          fail('file/body-range');
        }
        if (bytes.length === 0) return length;
        const next = await file.write(bytes, start, {
          signal,
          overwrite: true,
        });
        return next.length;
      });
      if (result === null) fail('file/body-transfer');
      return result;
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
          const length = await withPending(
            metadata.transfer,
            (file, progress) => publish(record, metadata, file, progress),
          );
          if (length === null) fail('file/body-length');
        }
        return metadata.length;
      }
      const length = await withPending(transfer, async (file, progress) => {
        if (file.manifest !== null || progress.length !== manifest.length) {
          fail('file/body-length');
        }
        await verifyPending(file, manifest, signal);
        signal?.throwIfAborted();
        const metadata = {
          manifest: id,
          length: manifest.length,
          root: manifest.root,
          fileId: manifest.fileId,
          rev: manifest.rev,
          transfer,
        };
        const record = await set(await recordId(id), metadata);
        return publish(record, metadata, file, progress);
      });
      if (length === null) fail('file/body-length');
      return length;
    });

  const has = (id) => ready() && isBlobId(id) && available.has(id);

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
      const reference = record.data.binary;
      if (
        reference?.namespace !== source.namespace ||
        reference.size !== manifest.length
      ) {
        fail('file/body-length');
      }
      await source.check();
      const reader = await binary.openSealed(reference);
      try {
        signalOf(signal, source.signal)?.throwIfAborted();
        const current = await storage.readRecord(record.recordId);
        if (current?.revision !== record.revision) fail('file/body-record');
        await source.check();
        await set(await recordId(id), { ...fields, binary: reference });
      } finally {
        await reader.close();
      }
      available.add(id);
      return manifest.length;
    });

  const read = async function* (id, start = 0, length, abort) {
    const reading = signalOf(signal, abort);
    reading?.throwIfAborted();
    if (
      !isBlobId(id) ||
      !isCount(start) ||
      (length !== undefined && !isCount(length))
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
      yield* readRange(binary, found.metadata.binary, {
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

  const serve = async (id, request, options = {}) => {
    await open();
    if (!has(id)) return null;
    const found = await find(id);
    if (!found?.metadata.binary) return null;
    const { record, metadata } = found;
    const active = readers.get(id) ?? 0;
    readers.set(id, active + 1);
    const release = () => {
      const count = readers.get(id) - 1;
      if (count === 0) readers.delete(id);
      else readers.set(id, count);
    };
    let held = false;
    const waitUntil = (lifetime) => {
      const closed = lifetime.finally(release);
      options.waitUntil?.(closed);
      held = true;
    };
    const authorize = async () => {
      const current = await storage.readRecord(record.recordId);
      if (current?.revision !== record.revision) return false;
      return options.authorize?.();
    };
    try {
      return await serveMedia(binary, request, metadata.binary, {
        signal: signalOf(signal, options.signal),
        contentType: options.contentType,
        authorize,
        waitUntil,
      });
    } finally {
      if (!held) release();
    }
  };

  const evict = (id, candidates) =>
    serial(async () => {
      if (readers.has(id)) return false;
      const pending = await transferId(id);
      const current = isBlobId(id) ? await find(id) : null;
      if (current) {
        const { record, metadata } = current;
        if (readers.has(id)) return false;
        available.delete(id);
        await removeReference(record);
        if (!metadata.binary) {
          await discard(metadata.transfer);
        } else {
          const { namespace, digest } = metadata.binary;
          if (candidates) {
            const digests = candidates.get(namespace) ?? new Set();
            digests.add(digest);
            candidates.set(namespace, digests);
          } else {
            await storage.collectBinary(namespace, {
              digests: [digest],
              signal,
            });
          }
        }
        return true;
      }
      return discard(pending);
    });

  return { begin, append, complete, link, has, read, serve, evict, open };
};

export { createProtectedFileBodies };
