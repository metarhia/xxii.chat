import {
  binaryNamespace,
  binaryReaders,
  draftKey,
  readBytes,
  readRange,
  stopStream,
  withDraft,
  writeBytes,
} from './binary-io.js';
import { serveMedia } from './globalstorage.js';
import {
  EDIT_PREFIX,
  POSTER_FILE,
  TYPES,
  isOpen,
  nextMeta,
  programFileOf,
  recordingUrlOf,
  typeOf,
} from './recording-files.js';
import { durationBytesOf, durationSlotOf } from './recording-webm.js';
import { sha256Hex } from './hash.js';
import { isDeviceId, isUserId } from './ids.js';
import {
  findProductRecord,
  productData,
  productId,
  productRecord,
} from './storage-schema.js';
import { queueLock } from './queue-lock.js';
import { forEachPage } from './query-pages.js';
import { codedError } from './coded-error.js';

const NOT_WRITABLE = 'The recording is not writable';

const ranged = (code, message) => {
  const error = new RangeError(message);
  error.code = code;
  return error;
};
const ENTITY = 'local-recording';
const POSTER = 'local-recording-poster';
const ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const EXTENSIONS = new Set(['mp4', 'webm', 'm4a', 'mov', 'ogv']);
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_STAGE = 64 * 1024 * 1024;
const MAX_POSTER = 2 * 1024 * 1024;
const MAX_META = 32 * 1024;
const MAX_QUEUE = 32;
const MAX_OPEN = 8;
const KEEP_MS = 30000;
const MAX_KEPT = 16;
const PAGE = 64;
const MAX_PAGE = 100;
const encoder = new TextEncoder();

const validId = (id) => typeof id === 'string' && ID.test(id);

const durationOf = (value, fallback) =>
  Number.isFinite(value) && value >= 0 ? value : fallback;

const mimeOf = (value, extension) => {
  const fallback = TYPES[extension];
  if (typeof value !== 'string' || value.length > 255) return fallback;
  const type = typeOf(value);
  const compatible =
    type === fallback || (extension === 'webm' && type === 'audio/webm');
  return compatible ? value : fallback;
};

const jsonOf = (value) => {
  const json = JSON.stringify(value);
  if (!json || encoder.encode(json).length > MAX_META) {
    throw codedError(
      'recording.error.invalidMeta',
      'Invalid recording metadata',
    );
  }
  return JSON.parse(json);
};

const initialMeta = (recording, input) => {
  const meta = jsonOf(input);
  if (
    !meta ||
    !EXTENSIONS.has(meta.extension) ||
    typeof meta.title !== 'string' ||
    !Number.isFinite(meta.started)
  ) {
    throw codedError(
      'recording.error.invalidMeta',
      'Invalid recording metadata',
    );
  }
  return {
    ...meta,
    id: recording,
    mime: mimeOf(meta.mime, meta.extension),
    duration: 0,
    stopped: 0,
    size: 0,
    state: 'recording',
  };
};

const viewOf = (meta, poster) => ({
  ...meta,
  posterUrl:
    poster && !isOpen(meta) ? recordingUrlOf(meta.id, POSTER_FILE) : '',
});

const isFinished = ({ data }) =>
  data?.meta?.state === 'done' || data?.meta?.state === 'interrupted';

const slotOf = (value) => {
  if (value === undefined || value === null) return null;
  const { offset, scale } = value;
  const isOffset = Number.isSafeInteger(offset) && offset >= 0;
  if (!isOffset || !Number.isFinite(scale) || scale <= 0) {
    throw codedError(
      'recording.error.invalidSlot',
      'Invalid recording duration slot',
    );
  }
  return { offset, scale };
};

const recoveredMeta = ({ meta, writing }, size) => {
  // Only an acknowledged append advances the duration staged for that chunk.
  const duration =
    writing && writing.size <= size ? writing.duration : meta.duration;
  return { ...meta, size, duration };
};

const createRecordingStore = ({ storage, proxy, account, report }) => {
  const binary = storage.binary;
  const sessions = new Map();
  const readers = binaryReaders();
  const lent = new Map();
  const closing = new Set();
  const queue = queueLock({
    limit: MAX_QUEUE,
    busy: () =>
      codedError('recording.error.storeBusy', 'Recording store is busy'),
  });
  const run = async (action) => queue(action);

  const owner = async () => {
    const signal = account.signal?.();
    const own = await account();
    signal?.throwIfAborted();
    if (!isUserId(own?.userId) || !isDeviceId(own.deviceId)) return null;
    const { userId, deviceId } = own;
    const current = async () => {
      const latest = await account();
      return latest?.userId === userId && latest.deviceId === deviceId;
    };
    const check = async () => {
      const valid = await current();
      if (!valid) {
        throw codedError(
          'recording.error.accountChanged',
          'Recording account changed',
        );
      }
      return true;
    };
    const scope = `local:recordings:${userId}`;
    return {
      scope,
      namespace: await binaryNamespace(scope),
      current,
      check,
      signal,
    };
  };

  const requireOwner = async () => {
    const lease = await owner();
    if (!lease) {
      throw codedError(
        'recording.error.accountUnavailable',
        'Recording account unavailable',
      );
    }
    return lease;
  };

  const keysOf = async (lease, recording) => {
    if (!validId(recording)) {
      throw codedError('recording.error.invalidId', 'Invalid recording ID');
    }
    const key = await sha256Hex(encoder.encode(`${lease.scope}/${recording}`));
    return { id: `recording-${key}`, poster: `poster-${key}` };
  };

  const matches = (record, lease, recording, entity = ENTITY) =>
    record?.entity === entity &&
    record.scope === lease.scope &&
    !record.deleted &&
    record.data?.recording === recording;

  const recordOf = async (lease, recording) => {
    const { id } = await keysOf(lease, recording);
    const record = await findProductRecord(storage, id, {
      entity: ENTITY,
      scope: lease.scope,
    });
    return matches(record, lease, recording) ? record : null;
  };

  const posterOf = async (lease, recording) => {
    const { poster } = await keysOf(lease, recording);
    const record = await findProductRecord(storage, poster, {
      entity: POSTER,
      scope: lease.scope,
    });
    return matches(record, lease, recording, POSTER) ? record : null;
  };

  const update = async (lease, record, fields) => {
    await lease.check();
    const data = { ...record.data, ...fields };
    const revision = await storage.set(
      record.recordId,
      productData(record.entity, record.id, data),
      {
        entity: record.entity,
        scope: lease.scope,
        sync: 'local',
        revision: record.revision,
        signal: lease.signal,
      },
    );
    if (!revision) {
      throw codedError('recording.error.changed', 'Recording changed');
    }
    return { ...record, revision, data };
  };

  const transferOf = (id) => `capture-${id}`;
  const useDraft = (lease, id, use, create = false) => {
    const options = { existing: !create, signal: lease.signal };
    if (create) options.hash = 'tree';
    return withDraft(binary, lease.scope, transferOf(id), use, options);
  };
  const takesHead = ({ extension, imported }, length) =>
    length === 0 && extension === 'webm' && imported !== true;

  const useWritable = async (lease, id, use) => {
    const result = await useDraft(lease, id, async (file) => {
      if (file.manifest !== null) {
        throw codedError('recording.error.notWritable', NOT_WRITABLE);
      }
      const { length } = await file.progress();
      return use(file, length);
    });
    if (!result) throw codedError('recording.error.notWritable', NOT_WRITABLE);
    return result;
  };
  const discardDraft = async (lease, id) =>
    binary.discard(await draftKey(lease.scope, transferOf(id)));
  const dropDraft = async (lease, id) => {
    const options = { existing: true, recover: false, signal: lease.signal };
    const found = () => true;
    const key = transferOf(id);
    const isDraft = await withDraft(binary, lease.scope, key, found, options);
    if (isDraft) await discardDraft(lease, id);
  };
  const create = async (lease, entity, id, data) => {
    const recordId = productId(entity, lease.scope, id);
    const revision = await storage.set(
      recordId,
      productData(entity, id, data),
      {
        entity,
        scope: lease.scope,
        sync: 'local',
        revision: null,
        signal: lease.signal,
      },
    );
    if (!revision) {
      throw codedError(
        'recording.error.idUnavailable',
        'Recording ID is unavailable',
      );
    }
    return { id, recordId, entity, scope: lease.scope, revision, data };
  };
  const release = (id) => {
    const session = sessions.get(id);
    if (!session) return;
    session.client.off('close', session.closed);
    sessions.delete(id);
  };

  const sessionOf = async (lease, recording, context) => {
    const record = await recordOf(lease, recording);
    const session = sessions.get(record?.id);
    if (
      !session ||
      session.client !== context?.client ||
      !isOpen(record.data.meta)
    ) {
      throw codedError(
        'recording.error.notOpenTab',
        'The recording is not open in this tab',
      );
    }
    await session.lease.check();
    return record;
  };

  const retire = (key, entry) => {
    clearTimeout(entry.timer);
    if (lent.get(key) === entry) lent.delete(key);
    return entry.reader.then((reader) => reader?.close());
  };

  const retireAll = (id) =>
    Promise.allSettled(
      Array.from(lent, ([key, entry]) => entry.id === id && retire(key, entry)),
    );

  // A sealed body stays open between range requests of one player
  const lend = (id, reference) => {
    const key = `${id}/${reference.namespace}/${reference.digest}`;
    let entry = lent.get(key);
    if (entry) {
      lent.delete(key);
    } else {
      const reader = binary.openSealed(reference).catch(() => null);
      entry = { id, reader, users: 0, timer: 0 };
    }
    lent.set(key, entry);
    for (const [old, item] of lent) {
      if (lent.size <= MAX_KEPT) break;
      if (item.users === 0) retire(old, item).catch(report);
    }
    entry.users++;
    clearTimeout(entry.timer);
    let isReturned = false;
    const release = () => {
      if (isReturned) return;
      isReturned = true;
      entry.users--;
      if (entry.users > 0 || lent.get(key) !== entry) return;
      const idle = () => retire(key, entry).catch(report);
      entry.timer = setTimeout(idle, KEEP_MS);
      entry.timer.unref?.();
    };
    return { reader: entry.reader, release };
  };

  const finishReaders = async (id, action) => {
    closing.add(id);
    try {
      await readers.cancel(id);
      await retireAll(id);
      return await action();
    } finally {
      closing.delete(id);
    }
  };

  const list = async ({ after = null, limit = PAGE } = {}, active = false) => {
    const lease = await owner();
    if (!lease) return { items: [], next: null };
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE) {
      throw ranged('recording.error.pageSize', 'Invalid recordings page size');
    }
    let offset = after ?? 0;
    const items = [];
    for (;;) {
      const size = limit - items.length;
      const page = await storage.query({
        entity: ENTITY,
        scope: lease.scope,
        limit: size,
        sort: '-meta.started',
        where: {
          'meta.state': {
            in: active
              ? ['done', 'interrupted', 'recording', 'paused']
              : ['done', 'interrupted'],
          },
        },
        offset,
      });
      offset += page.items.length;
      for (const item of page.items) {
        const record = productRecord(item);
        const { recording, meta } = record.data;
        if (
          isFinished(record) ||
          (active &&
            isOpen(meta) &&
            validId(recording) &&
            !recording.startsWith(EDIT_PREFIX))
        ) {
          items.push(viewOf(meta, record.data.poster));
        }
      }
      const isLast =
        page.total === null ? page.items.length < size : offset >= page.total;
      if (isLast || page.items.length === 0) {
        offset = null;
        break;
      }
      if (items.length === limit) break;
    }
    await lease.check();
    return { items, next: offset };
  };

  const meta = async ({ recording } = {}) => {
    const lease = await owner();
    if (!lease || !validId(recording)) return null;
    const record = await recordOf(lease, recording);
    await lease.check();
    return record && isFinished(record)
      ? viewOf(record.data.meta, record.data.poster)
      : null;
  };

  const source = async (recording, file, { preview = false } = {}) => {
    const lease = await owner();
    if (!lease || !validId(recording)) return null;
    const record = await recordOf(lease, recording);
    if (!record || closing.has(record.id)) return null;
    const view = viewOf(record.data.meta, record.data.poster);
    const draft =
      preview &&
      recording.startsWith(EDIT_PREFIX) &&
      record.data.verifying === true &&
      isOpen(record.data.meta);
    if (!isFinished(record) && !draft) return null;
    if (file !== programFileOf(view.extension) && file !== POSTER_FILE) {
      return null;
    }
    const asset =
      file === POSTER_FILE ? await posterOf(lease, recording) : record;
    const pending = draft && asset === record;
    if (!pending && asset?.data?.binary?.namespace !== lease.namespace) {
      return null;
    }
    const size = pending ? view.size : asset?.data?.binary?.size;
    if (!asset || !Number.isSafeInteger(size) || size < 1) return null;
    const mime = file === POSTER_FILE ? TYPES.jpg : view.mime;
    await lease.check();
    const reference = pending
      ? await draftKey(lease.scope, transferOf(record.id), { size })
      : asset.data.binary;
    const current = async () => {
      await lease.check();
      if (closing.has(record.id)) return false;
      const latest = await storage.readRecord(asset.recordId);
      return latest?.revision === asset.revision;
    };
    const read = async function* (offset, length, signal) {
      const readable = await current();
      if (!readable) {
        throw codedError(
          'recording.error.finalizing',
          'The recording is being finalized',
        );
      }
      const reader = readers.open(record.id, [signal, lease.signal], (active) =>
        readRange(binary, reference, {
          offset,
          length,
          pending,
          signal: active,
        }),
      );
      yield* reader.read(lease.check);
    };
    const link = pending
      ? null
      : {
          record: asset,
          namespace: asset.data.binary.namespace,
          check: lease.check,
          signal: lease.signal,
        };
    const serve = async (request, waitUntil) => {
      let lifetime;
      const reading = readers.track(record.id, [lease.signal], () => lifetime);
      const loan = pending ? null : lend(record.id, reference);
      const done = () => {
        loan?.release();
        return reading.close();
      };
      const hold = (promise) => {
        lifetime = promise;
        waitUntil?.(promise.finally(done));
        if (!waitUntil) promise.finally(done);
      };
      try {
        const reader = await loan?.reader;
        return await serveMedia(binary, request, reference, {
          pending,
          reader,
          contentType: mime,
          signal: reading.signal,
          waitUntil: hold,
          authorize: current,
        });
      } finally {
        if (!lifetime) await done();
      }
    };
    return { meta: view, size, mime, read, link, serve };
  };

  const patch = async (lease, file, record, progress, duration) => {
    const { slot } = record.data;
    if (!slot || file.manifest !== null || slot.offset + 8 > progress.length) {
      return;
    }
    await lease.check();
    await file.write(durationBytesOf(duration, slot.scale), slot.offset, {
      overwrite: true,
    });
  };

  const end = (lease, record, input, type) =>
    finishReaders(record.id, async () => {
      const finalize = async (file) => {
        const progress = await file?.progress();
        const size = progress?.length ?? 0;
        if (type === 'close' && size === 0) {
          throw codedError('recording.error.empty', 'The recording is empty');
        }
        const current = recoveredMeta(record.data, size);
        const duration = durationOf(input.duration, current.duration);
        const people = Array.isArray(input.people)
          ? jsonOf(input.people)
          : undefined;
        const next = nextMeta(current, {
          type,
          size,
          duration,
          people,
          time: Date.now(),
        });
        if (input.mime !== undefined) {
          next.mime = mimeOf(input.mime, current.extension);
        }
        const meta = jsonOf(next);
        const fields = { meta, writing: null, verifying: false };
        if (size > 0) {
          if (!record.data.verifying) {
            await patch(lease, file, record, progress, duration);
          }
          await file.seal({
            signal: lease.signal,
            authorize: lease.check,
            published: (reference) =>
              update(lease, record, {
                ...fields,
                binary: reference,
              }),
          });
        } else {
          await update(lease, record, fields);
        }
        release(record.id);
        return {
          meta: viewOf(meta, record.data.poster),
        };
      };
      const result = await useDraft(lease, record.id, finalize);
      if (result === null) return finalize(null);
      if (result.meta.size === 0) await discardDraft(lease, record.id);
      return result;
    });

  const collectOf = async (lease, records) => {
    const references = records
      .map((item) => item.data.binary)
      .filter((ref) => ref?.namespace === lease.namespace);
    if (references.length === 0) return;
    await storage.collectBinary(lease.namespace, {
      references,
      signal: lease.signal,
    });
  };

  const erase = (lease, record, collect = false) =>
    finishReaders(record.id, async () => {
      const poster = await posterOf(lease, record.data.recording);
      const { poster: posterId } = await keysOf(lease, record.data.recording);
      await lease.check();
      await dropDraft(lease, record.id);
      await dropDraft(lease, posterId);
      const removed = [];
      try {
        for (const item of poster ? [poster, record] : [record]) {
          const { entity, scope, revision, recordId } = item;
          const isRemoved = await storage.delete(recordId, {
            entity,
            scope,
            sync: 'local',
            revision,
            signal: lease.signal,
          });
          if (!isRemoved) {
            throw codedError('recording.error.changed', 'Recording changed');
          }
          removed.push(item);
        }
      } finally {
        if (collect) await collectOf(lease, removed);
      }
      release(record.id);
      return true;
    });

  const editableOf = async (lease, recording, context) => {
    const record = await sessionOf(lease, recording, context);
    if (record.data.verifying) {
      throw codedError('recording.error.frozen', 'The edited copy is frozen');
    }
    return record;
  };

  const fromStream = (limit, action) => async (input, context) => {
    const bytes = context.getStream(input?.id);
    try {
      if (
        !Number.isSafeInteger(bytes.size) ||
        bytes.size < 1 ||
        bytes.size > limit
      ) {
        throw codedError(
          'recording.error.streamSize',
          'Invalid recording stream size',
        );
      }
      return await run(async () => {
        const lease = await requireOwner();
        const record = await editableOf(lease, input.recording, context);
        const data = await readBytes(bytes, bytes.size, lease.check);
        return action(lease, record, data, input);
      });
    } catch (error) {
      await stopStream(bytes);
      throw error;
    }
  };

  const change =
    (type) =>
    ({ recording }, context) =>
      run(async () => {
        const lease = await requireOwner();
        const record = await editableOf(lease, recording, context);
        const next = nextMeta(record.data.meta, { type });
        await update(lease, record, { meta: next });
        return { meta: next };
      });

  const finish = (type) => (input, context) =>
    run(async () => {
      const lease = await requireOwner();
      const record = await sessionOf(lease, input.recording, context);
      if (
        type === 'close' &&
        input.recording.startsWith(EDIT_PREFIX) &&
        record.data.meta.imported !== true &&
        !record.data.verifying
      ) {
        throw codedError(
          'recording.error.unverified',
          'The edited copy has not been verified',
        );
      }
      try {
        return await end(lease, record, input, type);
      } catch (error) {
        release(record.id);
        throw error;
      }
    });

  const place = ({ recording, offset, bytes, overwrite }, { signal }) =>
    run(async () => {
      const lease = await requireOwner();
      const record = await recordOf(lease, recording);
      if (!record || !isOpen(record.data.meta) || record.data.verifying) {
        throw codedError(
          'recording.error.notOpen',
          'The recording is not open',
        );
      }
      if (record.data.writing?.size !== offset + bytes.length) {
        throw codedError(
          'recording.error.notStaged',
          'The recording write is not staged',
        );
      }
      return useWritable(lease, record.id, async (file, length) => {
        if (offset > length) {
          throw ranged('recording.error.gap', 'The recording has a gap');
        }
        const options = { signal, overwrite, check: lease.check };
        return { length: await writeBytes(file, bytes, offset, options) };
      });
    });

  const api = {
    list: (args) => list(args, true),
    meta,

    open: ({ recording, meta: input }, context) =>
      run(async () => {
        const lease = await requireOwner();
        const { id } = await keysOf(lease, recording);
        if (sessions.size >= MAX_OPEN) {
          throw codedError(
            'recording.error.tooManyOpen',
            'Too many open recordings',
          );
        }
        const existing = await recordOf(lease, recording);
        if (!context?.client || sessions.has(id) || existing) {
          throw codedError(
            'recording.error.idUnavailable',
            'Recording ID is unavailable',
          );
        }
        const made = initialMeta(recording, input);
        const { client, peerId } = context;
        if (!proxy.port(peerId)) {
          throw codedError(
            'recording.error.tabDisconnected',
            'Recording tab disconnected',
          );
        }
        const closed = () => release(id);
        const session = { client, lease, closed };
        client.on('close', closed);
        sessions.set(id, session);
        try {
          await useDraft(lease, id, () => {}, true);
          await lease.check();
          await create(lease, ENTITY, id, {
            recording,
            meta: made,
            slot: null,
            writing: null,
            poster: false,
            verifying: false,
          });
          await lease.check();
          if (sessions.get(id) !== session) {
            throw codedError(
              'recording.error.tabDisconnected',
              'Recording tab disconnected',
            );
          }
        } catch (error) {
          release(id);
          await discardDraft(lease, id).catch(report);
          throw error;
        }
        const key = await draftKey(lease.scope, transferOf(id));
        return { meta: made, draft: { namespace: key.namespace, id: key.id } };
      }),

    stage: ({ recording, size, duration, slot }, context) =>
      run(async () => {
        const lease = await requireOwner();
        const record = await editableOf(lease, recording, context);
        if (!Number.isSafeInteger(size) || size < 1 || size > MAX_STAGE) {
          throw codedError(
            'recording.error.writeSize',
            'Invalid recording write size',
          );
        }
        const head = slotOf(slot);
        return useWritable(lease, record.id, async (file, length) => {
          const current = recoveredMeta(record.data, length);
          if (head && !takesHead(current, length)) {
            throw codedError(
              'recording.error.invalidSlot',
              'Invalid recording duration slot',
            );
          }
          const writing = {
            size: length + size,
            duration: Math.max(
              current.duration,
              durationOf(duration, current.duration),
            ),
          };
          const meta = nextMeta(current, {
            type: 'progress',
            size: length,
            duration: current.duration,
          });
          await update(lease, record, {
            meta,
            slot: head ?? record.data.slot ?? null,
            writing,
          });
          return { offset: length };
        });
      }),

    reference: async ({ recording } = {}) => {
      const lease = await owner();
      if (!lease || !validId(recording)) return null;
      const record = await recordOf(lease, recording);
      const reference = record?.data?.binary;
      if (!record || !isFinished(record)) return null;
      if (reference?.namespace !== lease.namespace) return null;
      await lease.check();
      const { namespace, hash, digest, size } = reference;
      return { namespace, hash, digest, size };
    },

    write: fromStream(
      MAX_BYTES,
      async (lease, record, original, { duration }) =>
        useWritable(lease, record.id, async (file, length) => {
          const current = recoveredMeta(record.data, length);
          const head = takesHead(current, length)
            ? durationSlotOf(original)
            : null;
          const bytes = head?.bytes ?? original;
          const previousSlot = record.data.slot ?? null;
          const slot = head
            ? { offset: head.offset, scale: head.scale }
            : previousSlot;
          const writing = {
            size: length + bytes.length,
            duration: Math.max(
              current.duration,
              durationOf(duration, current.duration),
            ),
          };
          const staged = await update(lease, record, { slot, writing });
          await lease.check();
          await file.write(bytes, length, { signal: lease.signal });
          const next = nextMeta(current, { type: 'progress', ...writing });
          await update(lease, staged, { meta: next, writing: null });
          return { size: next.size };
        }),
    ),

    pause: change('pause'),
    resume: change('resume'),
    close: finish('close'),
    abort: finish('interrupt'),

    poster: fromStream(MAX_POSTER, async (lease, record, bytes) => {
      if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) {
        throw codedError(
          'recording.error.posterJpeg',
          'Invalid JPEG recording poster',
        );
      }
      const recording = record.data.recording;
      const { poster: id } = await keysOf(lease, recording);
      const present = await posterOf(lease, recording);
      if (!present) {
        await useDraft(
          lease,
          id,
          async (file) => {
            const progress = await file.progress();
            if (progress.length > bytes.length) {
              throw codedError(
                'recording.error.posterProgress',
                'Invalid poster progress',
              );
            }
            if (file.manifest === null) {
              await file.write(bytes, 0, {
                signal: lease.signal,
                overwrite: true,
              });
            }
            await file.seal({
              signal: lease.signal,
              authorize: lease.check,
              published: (reference) =>
                create(lease, POSTER, id, { recording, binary: reference }),
            });
          },
          true,
        );
      }
      await update(lease, record, { poster: true });
      return {};
    }),

    finishEdit: ({ recording, duration }, context) =>
      run(async () => {
        if (!validId(recording) || !recording.startsWith(EDIT_PREFIX)) {
          throw codedError(
            'recording.error.editNotOpen',
            'The edited copy is not open',
          );
        }
        const lease = await requireOwner();
        const record = await sessionOf(lease, recording, context);
        if (record.data.verifying) return {};
        const meta = await useDraft(lease, record.id, async (file) => {
          const progress = await file.progress();
          if (!progress.length || file.manifest !== null) {
            throw codedError(
              'recording.error.noVideo',
              'The encoder produced no video',
            );
          }
          const next = recoveredMeta(record.data, progress.length);
          next.duration = durationOf(duration, next.duration);
          await patch(lease, file, record, progress, next.duration);
          return next;
        });
        if (!meta) {
          throw codedError(
            'recording.error.noVideo',
            'The encoder produced no video',
          );
        }
        await update(lease, record, { meta, verifying: true, writing: null });
        return {};
      }),

    discardEdit: ({ recording }, context) =>
      run(async () => {
        if (!validId(recording) || !recording.startsWith(EDIT_PREFIX)) {
          return {};
        }
        const lease = await requireOwner();
        const record = await recordOf(lease, recording);
        if (!record || isFinished(record)) return {};
        const session = sessions.get(record.id);
        if (session && session.client !== context?.client) {
          throw codedError(
            'recording.error.editBusy',
            'The edited copy is open in another tab',
          );
        }
        await erase(lease, record);
        return {};
      }),

    repair: () =>
      run(async () => {
        const lease = await requireOwner();
        let repaired = 0;
        let failed = 0;
        const where = { 'meta.state': { in: ['recording', 'paused'] } };
        const query = {
          entity: ENTITY,
          scope: lease.scope,
          where,
          limit: PAGE,
        };
        await forEachPage(storage, query, {}, async (items) => {
          for (const item of items) {
            const record = productRecord(item);
            if (sessions.has(record.id)) continue;
            await lease.check();
            try {
              if (record.data.recording.startsWith(EDIT_PREFIX)) {
                await erase(lease, record);
              } else {
                await end(lease, record, {}, 'interrupt');
              }
              repaired++;
            } catch (error) {
              report(error);
              failed++;
            }
          }
        });
        return { repaired, failed };
      }),

    rename: ({ recording, title }) =>
      run(async () => {
        if (typeof title !== 'string' || !title.trim() || title.length > 512) {
          return false;
        }
        const lease = await requireOwner();
        const record = await recordOf(lease, recording);
        if (!record || !isFinished(record)) return false;
        await update(lease, record, {
          meta: { ...record.data.meta, title: title.trim() },
        });
        return true;
      }),

    remove: ({ recording }) =>
      run(async () => {
        const lease = await requireOwner();
        const record = await recordOf(lease, recording);
        if (!record || !isFinished(record)) return false;
        return erase(lease, record, true);
      }),
  };

  proxy.register('recordingstore', api);
  const close = async () => {
    for (const id of [...sessions.keys()]) release(id);
    const entries = Array.from(lent, ([key, entry]) => retire(key, entry));
    await Promise.allSettled(entries);
  };

  return { api, list, source, place, close };
};

export { createRecordingStore };
