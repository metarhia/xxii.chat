import {
  binaryNamespace,
  draftKey,
  leasedBinarySources,
  readBytes,
  readRange,
  sendBytes,
  stopStream,
  withDraft,
} from './binary-io.js';
import { serveMedia } from './globalstorage.js';
import { isDeviceId, isUserId } from './ids.js';
import { sha256Hex } from './hash.js';
import { findProductRecord, productId } from './storage-schema.js';
import {
  PIECE_BYTES,
  POSTER_INDEX,
  checkedManifest,
  isHash,
  pieceSize,
  pieceReference,
  pieceDestination,
  validIndex,
  verifiedPoster,
} from './video-pieces.js';
import { storageProducts } from './storage-products.js';
import { queueLock } from './queue-lock.js';

const ENTITY = 'local-video';
const POSTER = 'local-video-poster';
const MAX_ACTIVE = 16;
const MAX_SESSIONS = 16;
const MAX_QUEUE = 24;
const encoder = new TextEncoder();

const accountKey = (identity) => {
  if (identity === null || identity === undefined) return 'guest';
  const { userId, deviceId } = identity;
  if (!isUserId(userId) || !isDeviceId(deviceId)) {
    throw new Error('Video storage account is unavailable.');
  }
  return `${userId}:${deviceId}`;
};

const transferManifest = ({ size, pieceBytes, hashes, digest }) => ({
  hash: 'sha256',
  size,
  chunkSize: pieceBytes,
  chunks: hashes,
  digest,
});

const viewOf = (video, poster) => {
  if (!video) return null;
  const { manifest, complete, received } = video;
  const indices = complete ? [] : [...received];
  return { manifest, complete, indices, poster };
};

const posterId = (key) => `${key.recordId}:poster`;

const createVideoStore = ({
  storage,
  proxy,
  account,
  transfer,
  report = () => {},
}) => {
  const binary = storage.binary;
  const acquire = leasedBinarySources(binary, report);
  const sessions = new WeakMap();
  const connections = new Set();
  const active = new Map();
  const readers = new Map();
  const run = queueLock({
    limit: MAX_QUEUE,
    busy: () => new Error('Video storage is busy.'),
  });

  const keyFor = async (input, context) => {
    const { id, room } = input ?? {};
    const { client } = context ?? {};
    if (!client || !isHash(id) || !isHash(room)) {
      throw new Error('Invalid shared video link.');
    }
    const signal = account.signal?.();
    const owner = accountKey(await account());
    signal?.throwIfAborted();
    const partition = owner.split(':')[0];
    const hash = await sha256Hex(
      encoder.encode(
        JSON.stringify(['xxii-shared-video-v2', partition, room, id]),
      ),
    );
    const check = async () => {
      if (
        accountKey(await account()) !== owner ||
        sessions.get(client)?.controller.signal.aborted
      ) {
        throw new Error('Video storage account changed.');
      }
      return true;
    };
    const scope = `local:video:${hash}`;
    return {
      id,
      room,
      owner,
      recordId: `video:${hash}`,
      scope,
      namespace: await binaryNamespace(scope),
      transfer: `video-${hash}`,
      check,
      signal,
    };
  };

  const find = (key, entity, id) =>
    findProductRecord(storage, id, { entity, scope: key.scope });

  const products = storageProducts(storage);
  const set = async (key, entity, id, data, expected) => {
    const { scope, signal } = key;
    const recordId = productId(entity, scope, id);
    const options = { revision: expected, signal, sync: 'local' };
    const revision = await products.set(entity, scope, id, data, options);
    if (!revision) throw new Error('Stored video changed.');
    return { id, recordId, entity, scope, revision, data };
  };

  const draft = (key, use, options = {}) =>
    withDraft(binary, key.scope, key.transfer, use, {
      signal: key.signal,
      recover: false,
      ...options,
    });

  const bind = async (context, key) => {
    await key.check();
    const { client } = context;
    let connection = sessions.get(client);
    if (!connection) {
      const controller = new AbortController();
      const closed = () => {
        controller.abort();
        connection.resources.clear();
        client.off('close', closed);
        connections.delete(connection);
      };
      connection = { controller, resources: new Map(), closed };
      sessions.set(client, connection);
      connections.add(connection);
      client.on('close', closed);
    }
    const { resources } = connection;
    resources.delete(key.recordId);
    resources.set(key.recordId, key.owner);
    if (resources.size > MAX_SESSIONS) {
      resources.delete(resources.keys().next().value);
    }
  };

  const session = async (input, context) => {
    const key = await keyFor(input, context);
    const connection = sessions.get(context.client);
    if (
      !connection ||
      connection.controller.signal.aborted ||
      connection.resources.get(key.recordId) !== key.owner
    ) {
      throw new Error('Shared video session is unavailable.');
    }
    const { signal } = connection.controller;
    return {
      ...key,
      signal: key.signal ? AbortSignal.any([key.signal, signal]) : signal,
    };
  };

  const remember = (key, value) => {
    active.delete(key.recordId);
    active.set(key.recordId, value);
    if (active.size > MAX_ACTIVE) active.delete(active.keys().next().value);
    return value;
  };

  const scopeMatches = (key, record) =>
    record?.entity === ENTITY &&
    record.scope === key.scope &&
    !record.deleted &&
    record.data?.video === key.id;

  const binaryMatches = (key, manifest, record) => {
    const binary = record?.data?.binary;
    return (
      scopeMatches(key, record) &&
      binary?.namespace === key.namespace &&
      binary.digest === manifest.digest &&
      binary.size === manifest.size
    );
  };

  const posterMatches = (key, expected, record) =>
    record?.entity === POSTER &&
    record.scope === key.scope &&
    !record.deleted &&
    record.data?.video === key.id &&
    record.data.checksum === expected.checksum &&
    record.data.binary?.namespace === key.namespace &&
    record.data.binary.size === expected.size;

  const hasPoster = async (key, manifest) => {
    const expected = manifest?.details?.poster;
    if (!expected) return false;
    const record = await find(key, POSTER, posterId(key));
    if (!posterMatches(key, expected, record)) return false;
    try {
      const present = await binary.has(record.data.binary);
      await key.check();
      return present;
    } catch {
      return false;
    }
  };

  const resume = async (key, manifest) =>
    draft(
      key,
      async (file) => {
        const progress = await file.progress();
        if (
          progress.size !== manifest.size ||
          file.manifest?.digest !== manifest.digest
        ) {
          throw new Error('Cached video transfer does not match its manifest.');
        }
        const pieces = [];
        for (const range of progress.ranges) {
          for (
            let offset = range[0];
            offset < range[1];
            offset += PIECE_BYTES
          ) {
            pieces.push(offset / PIECE_BYTES);
          }
        }
        return pieces;
      },
      { existing: true, recover: true },
    );

  const fieldsOf = (key, manifest) => ({ video: key.id, manifest });

  const seal = async (key, video) => {
    const { record, manifest } = video;
    if (readers.has(key.recordId)) return video;
    await key.check();
    let sealed;
    await draft(
      key,
      (file) =>
        file.seal({
          signal: key.signal,
          authorize: key.check,
          published: async (reference) => {
            const data = { ...fieldsOf(key, manifest), binary: reference };
            sealed = await set(
              key,
              ENTITY,
              key.recordId,
              data,
              record.revision,
            );
          },
        }),
      { existing: true },
    );
    if (!binaryMatches(key, manifest, sealed)) {
      throw new Error('Cached video failed complete verification.');
    }
    video.record = sealed;
    video.complete = true;
    video.received.clear();
    return video;
  };

  const physical = async (key, video) => {
    const { manifest, record } = video;
    const progress = await resume(key, manifest);
    if (record.data.binary) {
      if (!binaryMatches(key, manifest, record)) {
        throw new Error('Stored video does not match its manifest');
      }
      if (await binary.has(record.data.binary)) {
        video.complete = true;
        return;
      }
      video.record = await set(
        key,
        ENTITY,
        key.recordId,
        {
          ...fieldsOf(key, manifest),
          binary: null,
        },
        record.revision,
      );
    }
    if (!progress) return;
    video.received = new Set(
      progress.filter((index) => validIndex(manifest, index)),
    );
    if (video.received.size === manifest.hashes.length) {
      await seal(key, video);
    }
  };

  const load = async (key) => {
    const known = active.get(key.recordId);
    if (known) return remember(key, known);
    const record = await find(key, ENTITY, key.recordId);
    if (!record) return null;
    if (!scopeMatches(key, record)) {
      throw new Error('Invalid cached video record.');
    }
    const manifest = await checkedManifest(key.id, record.data.manifest);
    if (!manifest) throw new Error('Invalid cached video manifest.');
    const video = {
      record,
      manifest,
      complete: false,
      received: new Set(),
    };
    await physical(key, video);
    return remember(key, video);
  };

  const restore = (input, context) =>
    run(async () => {
      const key = await keyFor(input, context);
      const video = await load(key);
      await bind(context, key);
      const poster = await hasPoster(key, video?.manifest);
      await key.check();
      return viewOf(video, poster);
    });

  const install = (input, context) =>
    run(async () => {
      const key = await keyFor(input, context);
      let video = await load(key);
      if (!video) {
        const manifest = await checkedManifest(key.id, input?.manifest);
        if (!manifest) throw new Error('Invalid shared video manifest.');
        await key.check();
        const record = await set(
          key,
          ENTITY,
          key.recordId,
          fieldsOf(key, manifest),
          null,
        );
        video = {
          record,
          manifest,
          complete: false,
          received: new Set(),
        };
        await physical(key, video);
        remember(key, video);
      }
      await bind(context, key);
      const poster = await hasPoster(key, video.manifest);
      await key.check();
      return viewOf(video, poster);
    });

  const details = async (input, context) => {
    const key = await keyFor(input, context);
    const record = await find(key, ENTITY, key.recordId);
    await key.check();
    if (!scopeMatches(key, record)) return null;
    const manifest = await checkedManifest(key.id, record.data.manifest);
    await key.check();
    return manifest?.details ?? null;
  };

  const writePoster = async (key, manifest, bytes) => {
    const expected = manifest?.details?.poster;
    if (bytes.byteLength !== expected?.size) return false;
    const verified = await verifiedPoster(expected, bytes);
    if (!verified) return false;
    if (await hasPoster(key, manifest)) return true;
    const id = posterId(key);
    const current = await find(key, POSTER, id);
    if (current && !posterMatches(key, expected, current)) return false;
    const transfer = `${key.transfer}-poster`;
    await key.check();
    return withDraft(
      binary,
      key.scope,
      transfer,
      async (file) => {
        if (file.manifest === null) {
          await file.write(bytes, 0, { signal: key.signal, overwrite: true });
        }
        await file.seal({
          signal: key.signal,
          authorize: key.check,
          published: (binary) =>
            set(
              key,
              POSTER,
              id,
              {
                video: key.id,
                checksum: expected.checksum,
                binary,
              },
              current?.revision ?? null,
            ),
        });
        return true;
      },
      { signal: key.signal, size: expected.size },
    );
  };

  const putBytes = async (key, video, index, bytes) => {
    const { manifest } = video;
    if (index === POSTER_INDEX) return writePoster(key, manifest, bytes);
    if (bytes.byteLength !== pieceSize(manifest, index)) return false;
    if (video.complete) {
      const checksum = await sha256Hex(bytes);
      return checksum === manifest.hashes[index];
    }
    await key.check();
    const options = { manifest: transferManifest(manifest) };
    await draft(
      key,
      (file) =>
        file.write(bytes, index * PIECE_BYTES, {
          signal: key.signal,
        }),
      options,
    );
    video.received.add(index);
    if (video.received.size === manifest.hashes.length) await seal(key, video);
    return true;
  };

  const put = async (input, context) => {
    const stream = context.getStream(input?.stream);
    try {
      return await run(async () => {
        const key = await session(input, context);
        const video = await load(key);
        const spec = pieceReference(video?.manifest, input.index);
        if (stream.size !== spec?.size) return false;
        const bytes = await readBytes(stream, spec.size, key.check);
        return putBytes(key, video, input.index, bytes);
      });
    } finally {
      if (stream.streaming) await stopStream(stream);
    }
  };

  const activePiece = async (input, context) => {
    const key = await session(input, context);
    const video = await run(() => load(key));
    const spec = pieceReference(video?.manifest, input.index);
    if (!spec) throw new Error('Invalid video piece.');
    const { resources } = sessions.get(context.client);
    const authorize = async () => {
      key.signal.throwIfAborted();
      await key.check();
      return resources.get(key.recordId) === key.owner;
    };
    const namespace = await binaryNamespace(`${key.scope}:peer-pieces`);
    return { key, video, spec, namespace, authorize };
  };

  const storeSource = async (namespace, spec, bytes, signal) => {
    const file = await binary.open({ namespace, size: spec.size, signal });
    try {
      await file.write(bytes, 0, { signal });
      return await file.seal({
        signal,
        authorize: (ref) =>
          ref.digest === spec.digest && ref.size === spec.size,
      });
    } finally {
      await file.close();
      await binary.discard({ namespace, id: file.id }).catch(report);
    }
  };

  const openTransfer = async (input, context) => {
    const stream = input?.stream ? context.getStream(input.stream) : null;
    let lease;
    try {
      const { key, video, spec, namespace, authorize } = await activePiece(
        input,
        context,
      );
      const { index } = input;
      let bytes;
      if (stream) {
        if (stream.size !== spec.size) return null;
        bytes = await readBytes(stream, spec.size, key.check);
        const checksum = await sha256Hex(bytes);
        if (checksum !== spec.digest) return null;
      }
      const allowed = await authorize();
      if (!allowed) return null;
      if (index === POSTER_INDEX) {
        const record = await find(key, POSTER, posterId(key));
        if (!posterMatches(key, video.manifest.details.poster, record)) {
          return null;
        }
        if (record.data.binary.digest !== spec.digest) return null;
        return transfer.offer(context.client, record.data.binary, {
          signal: key.signal,
          authorize,
        });
      }
      if (!bytes && !video.complete && !video.received.has(index)) return null;
      lease = await acquire(namespace, spec.digest, async () => {
        if (!bytes) {
          const ref = video.complete
            ? video.record.data.binary
            : await draftKey(key.scope, key.transfer, { recover: false });
          const blocks = readRange(binary, ref, {
            offset: index * PIECE_BYTES,
            length: spec.size,
            pending: !video.complete,
            signal: key.signal,
          });
          bytes = await readBytes(blocks, spec.size, key.check);
          const checksum = await sha256Hex(bytes);
          if (checksum !== spec.digest) return null;
        }
        return storeSource(namespace, spec, bytes, key.signal);
      });
      const current = await authorize();
      if (!lease || !current) return null;
      const offer = transfer.offer(context.client, lease.reference, {
        signal: key.signal,
        authorize,
        dispose: lease.close,
      });
      if (offer) lease = null;
      return offer;
    } finally {
      await lease?.close();
      if (stream?.streaming) await stopStream(stream);
    }
  };

  const receiveTransfer = async (input, context) => {
    const { key, spec, namespace, authorize } = await activePiece(
      input,
      context,
    );
    const { index, device } = input;
    if (typeof device !== 'string' || device.length !== 36) return false;
    const destination = pieceDestination(namespace, spec);
    const lease = await acquire(namespace, spec.digest, () =>
      transfer.download({
        client: context.client,
        device,
        retainPartial: false,
        signal: key.signal,
        authorize,
        destination,
        resource: { kind: 'video', id: key.id, index },
      }),
    );
    if (!lease) return false;
    try {
      const allowed = await authorize();
      if (!allowed) return false;
      const blocks = readRange(binary, lease.reference, {
        length: spec.size,
        signal: key.signal,
      });
      const bytes = await readBytes(blocks, spec.size, key.check);
      return await run(async () => {
        const allowed = await authorize();
        if (!allowed) return false;
        return putBytes(key, await load(key), index, bytes);
      });
    } finally {
      await lease.close();
    }
  };

  const send = (key, stream, blocks, length) =>
    sendBytes(stream, blocks, {
      length,
      signal: key.signal,
      check: key.check,
    });

  const readPoster = async (key, manifest, stream, context) => {
    const found = await hasPoster(key, manifest);
    if (!found) return false;
    const expected = manifest.details.poster;
    const { size } = expected;
    const record = await find(key, POSTER, posterId(key));
    if (!posterMatches(key, expected, record)) return false;
    const blocks = readRange(binary, record.data.binary, {
      length: size,
      signal: key.signal,
    });
    await key.check();
    const outbound = context.createStream('video-poster', size, stream);
    send(key, outbound, blocks, size).catch(report);
    return true;
  };

  const get = (input, context) =>
    run(async () => {
      const key = await session(input, context);
      const video = await load(key);
      const { index, stream } = input;
      if (typeof stream !== 'string' || !stream || stream.length > 128) {
        return false;
      }
      if (index === POSTER_INDEX) {
        return readPoster(key, video?.manifest, stream, context);
      }
      if (!validIndex(video?.manifest, index)) return false;
      if (!video.complete && !video.received.has(index)) return false;
      const { manifest } = video;
      const length = pieceSize(manifest, index);
      const range = { offset: index * PIECE_BYTES, length };
      if (video.complete && !binaryMatches(key, manifest, video.record)) {
        return false;
      }
      const reference = video.complete
        ? video.record.data.binary
        : await draftKey(key.scope, key.transfer, { recover: false });
      const blocks = readRange(binary, reference, {
        ...range,
        pending: !video.complete,
        signal: key.signal,
      });
      await key.check();
      const outbound = context.createStream('video', length, stream);
      const { recordId } = key;
      readers.set(recordId, (readers.get(recordId) ?? 0) + 1);
      send(key, outbound, blocks, length)
        .finally(() => {
          const remaining = readers.get(recordId) - 1;
          if (remaining > 0) {
            readers.set(recordId, remaining);
            return;
          }
          readers.delete(recordId);
          const current = active.get(recordId);
          if (
            !current?.complete &&
            current?.received.size === manifest.hashes.length
          ) {
            run(() => seal(key, current)).catch(report);
          }
        })
        .catch(report);
      return true;
    });

  const serve = async (request, input, { client, waitUntil }) => {
    const key = await keyFor(input, { client });
    const record = await find(key, ENTITY, key.recordId);
    const manifest = record?.data.manifest;
    if (!manifest || !binaryMatches(key, manifest, record)) return null;
    const authorize = async () => {
      await key.check();
      const current = await find(key, ENTITY, key.recordId);
      return current?.revision === record.revision;
    };
    const response = await serveMedia(binary, request, record.data.binary, {
      contentType: manifest.mime,
      signal: key.signal,
      authorize,
      waitUntil,
    });
    return response.status === 404 ? null : response;
  };

  proxy.register('videostore', {
    restore,
    install,
    details,
    get,
    put,
    openTransfer,
    receiveTransfer,
  });
  const close = () => {
    for (const connection of [...connections]) connection.closed();
  };

  return { serve, close };
};

export { createVideoStore };
