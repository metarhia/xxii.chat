import { readFile, readOptions, withFile } from './binary-io.js';
import { isDeviceId, isUserId } from './ids.js';
import { sendBinaryStream } from './globalstorage.js';
import { sha256Hex } from './hash.js';
import {
  PIECE_BYTES,
  POSTER_INDEX,
  checkedManifest,
  isHash,
  pieceSize,
  validIndex,
  verifiedPoster,
} from './video-pieces.js';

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
  version: 1,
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

const fetchPiece = async (stream, length, check) => {
  const bytes = new Uint8Array(length);
  let size = 0;
  for await (const part of stream) {
    await check();
    if (!(part instanceof Uint8Array) || part.length > length - size) {
      throw new Error('Invalid video stream length.');
    }
    bytes.set(part, size);
    size += part.length;
  }
  if (size !== length) throw new Error('Incomplete video stream.');
  return bytes;
};

const createVideoStore = ({ replica, proxy, account, report = () => {} }) => {
  const sessions = new WeakMap();
  const active = new Map();
  const readers = new Map();
  let pending = 0;
  let queue = Promise.resolve();

  const run = (operation) => {
    if (pending >= MAX_QUEUE) throw new Error('Video storage is busy.');
    pending++;
    const result = queue.then(operation).finally(() => pending--);
    queue = result.catch(() => {});
    return result;
  };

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
    };
    return {
      id,
      room,
      owner,
      recordId: `video:${hash}`,
      scope: `local:video:${hash}`,
      namespace: `video-${hash}`,
      transfer: `video-${hash}`,
      check,
      signal,
    };
  };

  const bind = async (context, key) => {
    await key.check();
    const { client } = context;
    let connection = sessions.get(client);
    if (!connection) {
      connection = { controller: new AbortController(), resources: new Map() };
      sessions.set(client, connection);
      client.on('close', () => {
        connection.controller.abort();
        connection.resources.clear();
      });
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
    const record = await replica.read(posterId(key));
    if (!posterMatches(key, expected, record)) return false;
    try {
      await withFile(replica.binary, readOptions(record, key.signal), (file) =>
        file.manifest(),
      );
      await key.check();
      return true;
    } catch {
      return false;
    }
  };

  const resume = async (key, manifest) => {
    const progress = await withFile(
      replica.binary,
      { id: key.transfer },
      (file) => file.progress(),
    );
    if (!progress) return null;
    if (
      progress.id !== key.transfer ||
      progress.namespace !== key.namespace ||
      progress.size !== manifest.size ||
      progress.manifest?.digest !== manifest.digest
    ) {
      throw new Error('Cached video transfer does not match its manifest.');
    }
    return progress;
  };

  const fieldsOf = (key, manifest) => ({ video: key.id, manifest });

  const seal = async (key, video) => {
    const { record, manifest } = video;
    if (readers.has(key.recordId)) return video;
    await key.check();
    const sealed = await withFile(
      replica.binary,
      { id: key.transfer },
      (file) =>
        replica.binary.publish(
          file,
          {
            id: key.recordId,
            entity: ENTITY,
            scope: key.scope,
            sync: false,
            fields: fieldsOf(key, manifest),
            expectedRevision: record.revision,
          },
          { signal: key.signal },
        ),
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
      try {
        await withFile(
          replica.binary,
          readOptions(record, key.signal),
          (file) => file.manifest(),
        );
        video.complete = true;
        if (progress?.sealed) {
          await withFile(replica.binary, { id: key.transfer }, (file) =>
            file.abort(),
          );
        }
        return;
      } catch (error) {
        if (error?.message !== 'Sealed binary file is missing') throw error;
      }
      const { id, entity, scope } = record;
      const base = { id, entity, scope, sync: false };
      const [replacement] = await replica.mutate([
        { ...base, op: 'reset-state', expectedRevision: record.revision },
        { ...base, op: 'assign', fields: fieldsOf(key, manifest) },
      ]);
      video.record = replacement;
    }
    if (!progress) return;
    video.started = true;
    video.received = new Set(
      progress.received.filter((index) => validIndex(manifest, index)),
    );
    if (progress.sealed || video.received.size === manifest.hashes.length) {
      await seal(key, video);
    }
  };

  const load = async (key) => {
    const known = active.get(key.recordId);
    if (known) return remember(key, known);
    const record = await replica.read(key.recordId);
    if (!record) return null;
    if (!scopeMatches(key, record)) {
      throw new Error('Invalid cached video record.');
    }
    const manifest = await checkedManifest(key.id, record.data.manifest);
    if (!manifest) throw new Error('Invalid cached video manifest.');
    const video = {
      record,
      manifest,
      started: false,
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
        const record = await replica.assign(
          ENTITY,
          key.recordId,
          fieldsOf(key, manifest),
          { scope: key.scope, sync: false },
        );
        video = {
          record,
          manifest,
          started: false,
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
    const record = await replica.read(key.recordId);
    await key.check();
    if (!scopeMatches(key, record)) return null;
    const manifest = await checkedManifest(key.id, record.data.manifest);
    await key.check();
    return manifest?.details ?? null;
  };

  const writePoster = async (key, manifest, stream) => {
    const expected = manifest?.details?.poster;
    if (!expected || stream.size !== expected.size) return false;
    const bytes = await fetchPiece(stream, expected.size, key.check);
    const verified = await verifiedPoster(expected, bytes);
    if (!verified) return false;
    if (await hasPoster(key, manifest)) return true;
    const id = posterId(key);
    const current = await replica.read(id);
    if (current && !posterMatches(key, expected, current)) return false;
    const transfer = `${key.transfer}-poster`;
    await key.check();
    await withFile(replica.binary, { id: transfer }, (file) => file.abort());
    return withFile(
      replica.binary,
      { id: transfer, namespace: key.namespace },
      async (file) => {
        try {
          await file.write(bytes);
          await key.check();
          const record = await replica.binary.publish(
            file,
            {
              id,
              entity: POSTER,
              scope: key.scope,
              fields: { video: key.id, checksum: expected.checksum },
              sync: false,
              expectedRevision: current?.revision ?? null,
            },
            { signal: key.signal },
          );
          return posterMatches(key, expected, record);
        } catch (error) {
          await file.abort().catch(report);
          throw error;
        }
      },
    );
  };

  const put = async (input, context) => {
    const stream = context.getStream(input?.stream);
    try {
      return await run(async () => {
        const key = await session(input, context);
        const video = await load(key);
        const { index } = input;
        if (index === POSTER_INDEX) {
          return writePoster(key, video?.manifest, stream);
        }
        if (!validIndex(video?.manifest, index)) return false;
        const { manifest } = video;
        const length = pieceSize(manifest, index);
        if (stream.size !== length) return false;
        const bytes = await fetchPiece(stream, length, key.check);
        if (video.complete) {
          const hash = await sha256Hex(bytes);
          return hash === manifest.hashes[index];
        }
        await key.check();
        await withFile(
          replica.binary,
          {
            id: key.transfer,
            namespace: key.namespace,
            manifest: transferManifest(manifest),
          },
          (file) => file.write(bytes, index * PIECE_BYTES),
        );
        video.started = true;
        video.received.add(index);
        if (video.received.size === manifest.hashes.length) {
          await seal(key, video);
        }
        return true;
      });
    } finally {
      if (stream.streaming) await stream.terminate().catch(() => {});
    }
  };

  const send = (key, stream, blocks, length) =>
    sendBinaryStream(stream, blocks, { length, check: key.check }).catch(
      report,
    );

  const readPoster = async (key, manifest, stream, context) => {
    const found = await hasPoster(key, manifest);
    if (!found) return false;
    const expected = manifest.details.poster;
    const { size } = expected;
    const record = await replica.read(posterId(key));
    if (!posterMatches(key, expected, record)) return false;
    const blocks = readFile(replica.binary, readOptions(record, key.signal), {
      length: size,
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
      const blocks = video.complete
        ? readFile(replica.binary, readOptions(video.record, key.signal), range)
        : readFile(replica.binary, { id: key.transfer }, range);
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

  proxy.register('videostore', { restore, install, details, get, put });
};

export { createVideoStore };
