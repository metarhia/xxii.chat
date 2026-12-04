import { readFile, withFile } from './binary-io.js';
import { MAX_FILE_SIZE } from './chat.js';
import { sha256Hex } from './hash.js';
import { isDeviceId, isHex64, isUserId } from './ids.js';

const ENTITY = 'local-file';
const CHUNK_BYTES = 4 * 1024 * 1024;
const HAVE_LIMIT = 64;
const WRITE_LIMIT = 4;
const encoder = new TextEncoder();

const fileOf = (input) => {
  const { checksum, size, mime } = input ?? {};
  if (
    !isHex64(checksum) ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > MAX_FILE_SIZE
  ) {
    return null;
  }
  return { checksum, size, mime: typeof mime === 'string' ? mime : '' };
};

const rangeOf = (size, options = {}) => {
  const { offset = 0, length = size - offset, signal } = options;
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length < 0 ||
    offset > size ||
    length > size - offset
  ) {
    throw new RangeError('Invalid local file range');
  }
  signal?.throwIfAborted();
  return { offset, length, signal };
};

const missing = () => Object.assign(new Error('files/missing'), { code: 404 });

const collect = async (source, size, check) => {
  if (source instanceof Blob) source = source.stream();
  const result = new Uint8Array(size);
  let length = 0;
  for await (const part of source) {
    await check();
    if (!(part instanceof Uint8Array) || part.byteLength > size - length) {
      throw new Error('File does not match its declared size');
    }
    result.set(part, length);
    length += part.byteLength;
  }
  if (length !== size) throw new Error('File does not match its declared size');
  return result;
};

const terminate = async (stream) => {
  try {
    await stream.terminate();
  } catch {
    // A closed stream has no remaining work to cancel.
  }
};

const createLocalAttachments = ({ replica, proxy, account, report }) => {
  const active = new Map();
  const readers = new Map();
  let writes = 0;

  const owner = async () => {
    const own = await account();
    if (!isUserId(own?.userId) || !isDeviceId(own.deviceId)) return null;
    const { userId, deviceId } = own;
    const scope = `local:attachments:${userId}`;
    const current = async () => {
      const found = await account();
      return found?.userId === userId && found.deviceId === deviceId;
    };
    const check = async () => {
      const isCurrent = await current();
      if (!isCurrent) {
        throw new Error('Local attachment account changed');
      }
    };
    return { userId, deviceId, scope, current, check };
  };

  const idOf = async (scope, checksum) => {
    const key = await sha256Hex(encoder.encode(`${scope}\0${checksum}`));
    return `local-file-${key}`;
  };

  const matches = (record, lease, checksum) =>
    record?.entity === ENTITY &&
    record.scope === lease.scope &&
    !record.deleted &&
    record.data?.checksum === checksum &&
    record.data.binary?.namespace === lease.scope;

  const authorize = (lease, file) => async (record) => {
    if (!matches(record, lease, file.checksum)) return false;
    if (record.data.binary.size !== file.size) return false;
    return lease.current();
  };

  const available = async (lease, file, record) => {
    if (!record) return false;
    const allowed = await authorize(lease, file)(record);
    if (!allowed) return false;
    try {
      await withFile(
        replica.binary,
        {
          record: record.id,
          authorize: authorize(lease, file),
        },
        (handle) => handle.manifest(),
      );
      return await lease.current();
    } catch (error) {
      if (
        error.message !== 'Sealed binary file is missing' &&
        error.message !== 'Binary resource is unavailable'
      ) {
        report(error);
      }
      return false;
    }
  };

  const lookup = async (lease, checksum) => {
    const id = await idOf(lease.scope, checksum);
    const record = await replica.read(id);
    return matches(record, lease, checksum) ? record : null;
  };

  const exclusive = async (id, task) => {
    const previous = active.get(id) ?? Promise.resolve();
    const result = previous.catch(() => {}).then(task);
    active.set(id, result);
    try {
      return await result;
    } finally {
      if (active.get(id) === result) active.delete(id);
    }
  };

  const useBytes = async (lease, file, record, range, use) => {
    const abort = new AbortController();
    const signal = range.signal
      ? AbortSignal.any([abort.signal, range.signal])
      : abort.signal;
    const source = readFile(
      replica.binary,
      { record: record.id, authorize: authorize(lease, file), signal },
      { ...range, signal },
    );
    const close = async () => {
      abort.abort();
      await source.return().catch(() => {});
    };
    let set = readers.get(record.id);
    if (!set) {
      set = new Set();
      readers.set(record.id, set);
    }
    set.add(close);
    try {
      return await use(source, signal);
    } finally {
      await close();
      set.delete(close);
      if (set.size === 0) readers.delete(record.id);
    }
  };

  const evict = async (lease, record) => {
    const { id, scope, revision, data } = record;
    await lease.check();
    await replica.mutate([
      {
        op: 'evict-state',
        entity: ENTITY,
        id,
        scope,
        sync: false,
        expectedRevision: revision,
      },
    ]);
    const set = readers.get(id);
    if (set) await Promise.allSettled([...set].map((close) => close()));
    await withFile(replica.binary, { id: `upload-${id}` }, (file) =>
      file.abort(),
    );
    await replica.binary.discard(data.binary);
  };

  const has = async (input) => {
    const file = fileOf(input);
    if (!file) return false;
    const lease = await owner();
    if (!lease) return false;
    return available(lease, file, await lookup(lease, file.checksum));
  };

  const read = async (input, options) => {
    const file = fileOf(input);
    if (!file) return null;
    const lease = await owner();
    if (!lease) return null;
    const range = rangeOf(file.size, options);
    const record = await lookup(lease, file.checksum);
    const present = await available(lease, file, record);
    if (!present) return null;
    return useBytes(lease, file, record, range, async (source, signal) => {
      const chunks = [];
      for await (const bytes of source) {
        await lease.check();
        signal.throwIfAborted();
        chunks.push(bytes);
      }
      await lease.check();
      signal.throwIfAborted();
      return new Blob(chunks, { type: file.mime });
    });
  };

  const put = async (input, source, expected = null) => {
    const file = fileOf(input);
    if (!file) throw new Error('Invalid local attachment');
    if (writes >= WRITE_LIMIT) {
      throw new Error('Local attachment storage is busy');
    }
    writes++;
    try {
      const lease = await owner();
      if (!lease) throw new Error('Local attachment account unavailable');
      if (
        expected &&
        (expected.userId !== lease.userId ||
          expected.deviceId !== lease.deviceId)
      ) {
        throw new Error('Local attachment account changed');
      }
      const { size, checksum } = file;
      const bytes = await collect(source, size, lease.check);
      const digest = await sha256Hex(bytes);
      if (digest !== checksum) {
        throw new Error('File does not match its checksum');
      }
      const { scope } = lease;
      const id = await idOf(scope, checksum);
      return await exclusive(id, async () => {
        await lease.check();
        const transfer = `upload-${id}`;
        const present = await replica.read(id);
        if (matches(present, lease, checksum)) {
          if (await available(lease, file, present)) {
            await withFile(replica.binary, { id: transfer }, (file) =>
              file.abort(),
            ).catch(report);
            return true;
          }
          await evict(lease, present);
        }
        return withFile(
          replica.binary,
          { id: transfer, namespace: scope },
          async (handle) => {
            const progress = await handle.progress();
            let publishing = false;
            try {
              if (!progress.sealed) {
                if (progress.size > size) {
                  throw new Error('Invalid local attachment progress');
                }
                for (let offset = 0; offset < size; offset += CHUNK_BYTES) {
                  await lease.check();
                  await handle.write(
                    bytes.subarray(offset, offset + CHUNK_BYTES),
                    offset,
                  );
                }
              }
              await lease.check();
              publishing = true;
              await replica.binary.publish(
                handle,
                {
                  id,
                  entity: ENTITY,
                  scope,
                  fields: { checksum },
                  sync: false,
                },
                { confirm: lease.check },
              );
              await lease.check();
              return true;
            } catch (error) {
              if (!publishing && !progress.sealed) {
                await handle.abort().catch(report);
              }
              throw error;
            }
          },
        );
      });
    } finally {
      writes--;
    }
  };

  const clear = async (checksums, expected) => {
    const lease = await owner();
    if (!lease) return;
    if (
      expected &&
      (lease.userId !== expected.userId || lease.deviceId !== expected.deviceId)
    ) {
      return;
    }
    for (const checksum of new Set(checksums)) {
      if (!isHex64(checksum)) continue;
      const id = await idOf(lease.scope, checksum);
      await exclusive(id, async () => {
        const record = await replica.read(id);
        if (matches(record, lease, checksum)) await evict(lease, record);
      });
    }
  };

  proxy.register('chatfiles', {
    upload: async (input, context) => {
      const source = context.getStream(input?.id);
      try {
        const file = fileOf(input);
        if (!file || source.size !== file.size) {
          throw new Error('Invalid local attachment');
        }
        return await put(file, source, input.expected);
      } catch (error) {
        await terminate(source);
        throw error;
      }
    },

    download: async (input, context) => {
      const file = fileOf(input);
      if (!file || typeof input.id !== 'string') throw missing();
      const { offset, length } = input;
      const range = rangeOf(file.size, { offset, length });
      const target = context.createStream(
        file.checksum,
        range.length,
        input.id,
      );
      const control = new AbortController();
      const stop = () => control.abort();
      target.on('close', stop);
      try {
        const lease = await owner();
        if (!lease) throw missing();
        const record = await lookup(lease, file.checksum);
        const present = await available(lease, file, record);
        if (!present) throw missing();
        await useBytes(
          lease,
          file,
          record,
          { ...range, signal: control.signal },
          async (source, signal) => {
            const cancel = () => terminate(target);
            signal.addEventListener('abort', cancel, { once: true });
            try {
              signal.throwIfAborted();
              for await (const bytes of source) {
                await lease.check();
                signal.throwIfAborted();
                if (!target.write(bytes)) await target.drain();
              }
              await lease.check();
              signal.throwIfAborted();
              await target.end();
            } finally {
              signal.removeEventListener('abort', cancel);
            }
          },
        );
        return { id: target.id, size: range.length };
      } catch (error) {
        await terminate(target);
        throw error;
      } finally {
        target.off('close', stop);
      }
    },

    have: async (input) => {
      const { files } = input ?? {};
      if (!Array.isArray(files)) return [];
      const lease = await owner();
      if (!lease) return [];
      const result = [];
      for (const input of files.slice(0, HAVE_LIMIT)) {
        const file = fileOf(input);
        if (!file) continue;
        const record = await lookup(lease, file.checksum);
        if (await available(lease, file, record)) result.push(file.checksum);
      }
      const current = await lease.current();
      return current ? result : [];
    },
  });

  return { has, read, put, clear };
};

export { createLocalAttachments };
