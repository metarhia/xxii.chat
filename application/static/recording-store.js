import { readFile, withFile } from './binary-io.js';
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

const ENTITY = 'local-recording';
const POSTER = 'local-recording-poster';
const ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const EXTENSIONS = new Set(['mp4', 'webm', 'm4a', 'mov', 'ogv']);
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_POSTER = 2 * 1024 * 1024;
const MAX_META = 32 * 1024;
const MAX_QUEUE = 32;
const MAX_OPEN = 8;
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
    throw new Error('Invalid recording metadata');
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
    throw new Error('Invalid recording metadata');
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

const readUpload = async (source, check) => {
  const bytes = new Uint8Array(source.size);
  let size = 0;
  for await (const block of source) {
    await check();
    if (!(block instanceof Uint8Array) || block.length > bytes.length - size) {
      throw new Error('Recording stream exceeds its declared size');
    }
    bytes.set(block, size);
    size += block.length;
  }
  if (size !== bytes.length) throw new Error('Recording stream is incomplete');
  return bytes;
};

const viewOf = ({ data }) => {
  const { meta, poster } = data;
  return {
    ...meta,
    posterUrl:
      poster && !isOpen(meta) ? recordingUrlOf(meta.id, POSTER_FILE) : '',
  };
};

const isFinished = ({ data }) =>
  data?.meta?.state === 'done' || data?.meta?.state === 'interrupted';

const recoveredMeta = ({ meta, writing }, size) => {
  const duration =
    writing && writing.size <= size ? writing.duration : meta.duration;
  return { ...meta, size, duration };
};

const createRecordingStore = ({ replica, proxy, account, report }) => {
  const sessions = new Map();
  const readers = new Map();
  const closing = new Set();
  let queue = Promise.resolve();
  let queued = 0;

  const run = (action) => {
    if (queued >= MAX_QUEUE) {
      return Promise.reject(new Error('Recording store is busy'));
    }
    queued++;
    const result = queue.then(action).finally(() => queued--);
    queue = result.catch(() => {});
    return result;
  };

  const owner = async () => {
    const own = await account();
    if (!isUserId(own?.userId) || !isDeviceId(own.deviceId)) return null;
    const { userId, deviceId } = own;
    const current = async () => {
      const latest = await account();
      return latest?.userId === userId && latest.deviceId === deviceId;
    };
    const check = async () => {
      const valid = await current();
      if (!valid) throw new Error('Recording account changed');
    };
    return { scope: `local:recordings:${userId}`, current, check };
  };

  const requireOwner = async () => {
    const lease = await owner();
    if (!lease) throw new Error('Recording account unavailable');
    return lease;
  };

  const keysOf = async (lease, recording) => {
    if (!validId(recording)) throw new Error('Invalid recording ID');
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
    const record = await replica.read(id);
    return matches(record, lease, recording) ? record : null;
  };

  const posterOf = async (lease, recording) => {
    const { poster } = await keysOf(lease, recording);
    const record = await replica.read(poster);
    return matches(record, lease, recording, POSTER) ? record : null;
  };

  const update = async (lease, record, fields) => {
    await lease.check();
    return replica.assign(record.entity, record.id, fields, {
      scope: lease.scope,
      sync: false,
      expectedRevision: record.revision,
    });
  };

  const transferOf = (id) => `capture-${id}`;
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
      throw new Error('The recording is not open in this tab');
    }
    await session.lease.check();
    return record;
  };

  const finishReaders = async (id, action) => {
    closing.add(id);
    try {
      const open = readers.get(id);
      if (open) await Promise.allSettled([...open].map((cancel) => cancel()));
      return await action();
    } finally {
      closing.delete(id);
    }
  };

  const list = async ({ after = null, limit = PAGE } = {}, active = false) => {
    const lease = await owner();
    if (!lease) return { items: [], next: null };
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE) {
      throw new RangeError('Invalid recordings page size');
    }
    const page = await replica.query(
      {
        entity: ENTITY,
        scope: lease.scope,
        limit,
        sort: { field: 'meta.started', order: 'desc' },
        offset: after ?? 0,
      },
      (record) => {
        if (isFinished(record)) return true;
        const { recording, meta } = record.data ?? {};
        return (
          active &&
          isOpen(meta) &&
          validId(recording) &&
          !recording.startsWith(EDIT_PREFIX)
        );
      },
    );
    await lease.check();
    return { items: page.records.map(viewOf), next: page.nextOffset };
  };

  const meta = async ({ recording } = {}) => {
    const lease = await owner();
    if (!lease || !validId(recording)) return null;
    const record = await recordOf(lease, recording);
    await lease.check();
    return record && isFinished(record) ? viewOf(record) : null;
  };

  const source = async (recording, file, { preview = false } = {}) => {
    const lease = await owner();
    if (!lease || !validId(recording)) return null;
    const record = await recordOf(lease, recording);
    if (!record || closing.has(record.id)) return null;
    const view = viewOf(record);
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
    if (!pending && asset?.data?.binary?.namespace !== lease.scope) return null;
    const size = pending ? view.size : asset?.data?.binary?.size;
    if (!asset || !Number.isSafeInteger(size) || size < 1) return null;
    const mime = file === POSTER_FILE ? TYPES.jpg : view.mime;
    const authorize = async (candidate) => {
      if (!matches(candidate, lease, recording, asset.entity)) return false;
      const binary = candidate.data.binary;
      if (
        binary?.namespace !== lease.scope ||
        binary.digest !== asset.data.binary.digest
      ) {
        return false;
      }
      return lease.current();
    };
    await lease.check();
    const read = async function* (offset, length, signal) {
      await lease.check();
      if (closing.has(record.id)) {
        throw new Error('The recording is being finalized');
      }
      const abort = new AbortController();
      const controller = signal
        ? AbortSignal.any([signal, abort.signal])
        : abort.signal;
      const options = { offset, length, signal: controller };
      const bytes = pending
        ? readFile(
            replica.binary,
            { id: transferOf(record.id), signal: controller },
            options,
          )
        : readFile(
            replica.binary,
            { record: asset.id, authorize, signal: controller },
            options,
          );
      const cancel = async () => {
        abort.abort();
        await bytes.return().catch(() => {});
      };
      let open = readers.get(record.id);
      if (!open) {
        open = new Set();
        readers.set(record.id, open);
      }
      open.add(cancel);
      try {
        for await (const block of bytes) {
          await lease.check();
          controller.throwIfAborted();
          yield block;
        }
      } finally {
        await cancel();
        open.delete(cancel);
        if (open.size === 0) readers.delete(record.id);
      }
    };
    const link = pending
      ? null
      : {
          id: asset.id,
          namespace: asset.data.binary.namespace,
          authorize,
        };
    return { meta: view, size, mime, read, link };
  };

  const append = async (lease, transfer, bytes, offset) => {
    await withFile(replica.binary, { id: transfer }, async (file) => {
      for (let start = 0; start < bytes.length; start += MAX_BYTES) {
        await lease.check();
        await file.write(
          bytes.subarray(start, start + MAX_BYTES),
          offset + start,
        );
      }
    });
  };

  const patch = async (lease, file, record, progress, duration) => {
    const { slot } = record.data;
    if (!slot || progress.sealed || slot.offset + 8 > progress.size) return;
    await lease.check();
    await file.write(durationBytesOf(duration, slot.scale), slot.offset, {
      overwrite: true,
    });
  };

  const end = (lease, record, input, type) =>
    finishReaders(record.id, async () => {
      const transfer = transferOf(record.id);
      const progress = await withFile(
        replica.binary,
        { id: transfer },
        (file) => file.progress(),
      );
      const size = progress?.size ?? 0;
      if (type === 'close' && size === 0) {
        throw new Error('The recording is empty');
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
        await withFile(replica.binary, { id: transfer }, async (file) => {
          if (!record.data.verifying) {
            await patch(lease, file, record, progress, duration);
          }
          await lease.check();
          await replica.binary.publish(
            file,
            {
              id: record.id,
              entity: ENTITY,
              scope: lease.scope,
              fields,
              sync: false,
              expectedRevision: record.revision,
            },
            { confirm: lease.check },
          );
        });
      } else {
        await withFile(replica.binary, { id: transfer }, (file) =>
          file.abort(),
        );
        await update(lease, record, fields);
      }
      release(record.id);
      return {
        meta: viewOf({ data: { meta, poster: record.data.poster } }),
      };
    });

  const erase = (lease, record) =>
    finishReaders(record.id, async () => {
      const poster = await posterOf(lease, record.data.recording);
      const { poster: posterId } = await keysOf(lease, record.data.recording);
      const records = poster ? [record, poster] : [record];
      await lease.check();
      await replica.mutate(
        records.map(({ id, entity, scope, revision }) => ({
          op: 'evict-state',
          id,
          entity,
          scope,
          sync: false,
          expectedRevision: revision,
        })),
      );
      release(record.id);
      await withFile(replica.binary, { id: transferOf(record.id) }, (file) =>
        file.abort(),
      );
      await withFile(replica.binary, { id: transferOf(posterId) }, (file) =>
        file.abort(),
      );
      for (const item of records) {
        const { binary } = item.data;
        if (binary) await replica.binary.discard(binary);
      }
      return true;
    });

  const fromStream = (limit, action) => async (input, context) => {
    const bytes = context.getStream(input?.id);
    try {
      if (
        !Number.isSafeInteger(bytes.size) ||
        bytes.size < 1 ||
        bytes.size > limit
      ) {
        throw new Error('Invalid recording stream size');
      }
      return await run(async () => {
        const lease = await requireOwner();
        const record = await sessionOf(lease, input.recording, context);
        if (record.data.verifying) throw new Error('The edited copy is frozen');
        const data = await readUpload(bytes, lease.check);
        return action(lease, record, data, input);
      });
    } catch (error) {
      await bytes.terminate().catch(() => {});
      throw error;
    }
  };

  const change =
    (type) =>
    ({ recording }, context) =>
      run(async () => {
        const lease = await requireOwner();
        const record = await sessionOf(lease, recording, context);
        if (record.data.verifying) throw new Error('The edited copy is frozen');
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
        throw new Error('The edited copy has not been verified');
      }
      try {
        return await end(lease, record, input, type);
      } catch (error) {
        release(record.id);
        throw error;
      }
    });

  const api = {
    list: (args) => list(args, true),
    meta,

    open: ({ recording, meta: input }, context) =>
      run(async () => {
        const lease = await requireOwner();
        const { id } = await keysOf(lease, recording);
        if (sessions.size >= MAX_OPEN) {
          throw new Error('Too many open recordings');
        }
        const existing = await replica.read(id);
        if (!context?.client || sessions.has(id) || existing) {
          throw new Error('Recording ID is unavailable');
        }
        const made = initialMeta(recording, input);
        const transfer = transferOf(id);
        const { client, peerId } = context;
        if (!proxy.port(peerId)) throw new Error('Recording tab disconnected');
        const closed = () => release(id);
        const session = { client, lease, closed };
        client.on('close', closed);
        sessions.set(id, session);
        try {
          await withFile(
            replica.binary,
            { id: transfer, namespace: lease.scope },
            () => {},
          );
          await lease.check();
          await replica.assign(
            ENTITY,
            id,
            {
              recording,
              meta: made,
              slot: null,
              writing: null,
              poster: false,
              verifying: false,
            },
            { scope: lease.scope, sync: false, expectedRevision: null },
          );
          await lease.check();
          if (sessions.get(id) !== session) {
            throw new Error('Recording tab disconnected');
          }
        } catch (error) {
          release(id);
          await withFile(replica.binary, { id: transfer }, (file) =>
            file.abort(),
          ).catch(report);
          throw error;
        }
        return { meta: made };
      }),

    write: fromStream(
      MAX_BYTES,
      async (lease, record, original, { duration }) => {
        const transfer = transferOf(record.id);
        const progress = await withFile(
          replica.binary,
          { id: transfer },
          (file) => file.progress(),
        );
        if (!progress || progress.sealed) {
          throw new Error('The recording is not writable');
        }
        const current = recoveredMeta(record.data, progress.size);
        const head =
          progress.size === 0 &&
          current.extension === 'webm' &&
          current.imported !== true
            ? durationSlotOf(original)
            : null;
        const bytes = head?.bytes ?? original;
        const previousSlot = record.data.slot ?? null;
        const slot = head
          ? { offset: head.offset, scale: head.scale }
          : previousSlot;
        const writing = {
          size: progress.size + bytes.length,
          duration: Math.max(
            current.duration,
            durationOf(duration, current.duration),
          ),
        };
        const staged = await update(lease, record, { slot, writing });
        await append(lease, transfer, bytes, progress.size);
        const next = nextMeta(current, { type: 'progress', ...writing });
        await update(lease, staged, { meta: next, writing: null });
        return { size: next.size };
      },
    ),

    pause: change('pause'),
    resume: change('resume'),
    close: finish('close'),
    abort: finish('interrupt'),

    poster: fromStream(MAX_POSTER, async (lease, record, bytes) => {
      if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) {
        throw new Error('Invalid JPEG recording poster');
      }
      const recording = record.data.recording;
      const { poster: id } = await keysOf(lease, recording);
      const present = await posterOf(lease, recording);
      if (!present) {
        const transfer = transferOf(id);
        await withFile(
          replica.binary,
          { id: transfer, namespace: lease.scope },
          async (file) => {
            const progress = await file.progress();
            try {
              if (!progress.sealed) {
                if (progress.size > bytes.length) {
                  throw new Error('Invalid poster progress');
                }
                await file.write(bytes, 0);
              }
              await lease.check();
              await replica.binary.publish(
                file,
                {
                  id,
                  entity: POSTER,
                  scope: lease.scope,
                  fields: { recording },
                  sync: false,
                },
                { confirm: lease.check },
              );
            } catch (error) {
              await file.abort().catch(report);
              throw error;
            }
          },
        );
      }
      await update(lease, record, { poster: true });
      return {};
    }),

    finishEdit: ({ recording, duration }, context) =>
      run(async () => {
        if (!validId(recording) || !recording.startsWith(EDIT_PREFIX)) {
          throw new Error('The edited copy is not open');
        }
        const lease = await requireOwner();
        const record = await sessionOf(lease, recording, context);
        if (record.data.verifying) return {};
        const meta = await withFile(
          replica.binary,
          { id: transferOf(record.id) },
          async (file) => {
            const progress = await file.progress();
            if (!progress.size || progress.sealed) {
              throw new Error('The encoder produced no video');
            }
            const next = recoveredMeta(record.data, progress.size);
            next.duration = durationOf(duration, next.duration);
            await patch(lease, file, record, progress, next.duration);
            return next;
          },
        );
        if (!meta) throw new Error('The encoder produced no video');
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
          throw new Error('The edited copy is open in another tab');
        }
        await erase(lease, record);
        return {};
      }),

    repair: () =>
      run(async () => {
        const lease = await requireOwner();
        let repaired = 0;
        let failed = 0;
        let after = null;
        do {
          const filters =
            after === null ? [] : [{ field: 'id', op: 'gt', value: after }];
          const page = await replica.query(
            { entity: ENTITY, scope: lease.scope, filters, limit: PAGE },
            (record) => isOpen(record.data?.meta) && !sessions.has(record.id),
          );
          for (const record of page.records) {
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
          after = page.nextOffset === null ? null : page.records.at(-1).id;
        } while (after !== null);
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
        return erase(lease, record);
      }),
  };

  proxy.register('recordingstore', api);
  return { api, list, source };
};

export { createRecordingStore };
