import {
  binaryNamespace,
  binaryReaders,
  readChunks,
  readRange,
  sendBytes,
  stopStream,
  waitForBinary,
} from './binary-io.js';
import { MAX_FILE_SIZE, PROFILE_PHOTO } from './chat.js';
import { isDeviceId, isHex64, isUserId } from './ids.js';
import { findProductRecord, productData, productId } from './storage-schema.js';
import { delay } from './metautil.js';

const ENTITY = 'local-file';
const HAVE_LIMIT = 64;
const WRITE_LIMIT = 4;
const PUBLICATION_WAIT_MS = 500;
const BUSY_RETRIES = 3;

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

const hostedReference = async (input, scope) => {
  const file = fileOf(input);
  if (!file || typeof scope !== 'string' || !scope.startsWith('hosted:')) {
    return null;
  }
  const name =
    input.entity === PROFILE_PHOTO ? `profile-photo:${scope}` : scope;
  const namespace = await binaryNamespace(name);
  return { namespace, hash: 'sha256', digest: file.checksum, size: file.size };
};

const retryDelay = (error, attempt) => {
  const isPending = error?.code === 404 || error?.code === 'ENOTFOUND';
  if (isPending && attempt === 0) return PUBLICATION_WAIT_MS;
  const isBusy = error?.code === 429 && attempt < BUSY_RETRIES;
  return isBusy ? PUBLICATION_WAIT_MS * 2 ** attempt : 0;
};

const createLocalAttachments = ({
  storage,
  proxy,
  account,
  fetchRemote,
  report,
}) => {
  const binary = storage.binary;
  const readers = binaryReaders();
  let writes = 0;

  const owner = async () => {
    const signal = account.signal?.();
    const own = await account();
    signal?.throwIfAborted();
    if (!isUserId(own?.userId) || !isDeviceId(own.deviceId)) return null;
    const { userId, deviceId } = own;
    const scope = `local:attachments:${userId}`;
    const current = async () => {
      const found = await account();
      return (
        !signal?.aborted &&
        found?.userId === userId &&
        found.deviceId === deviceId
      );
    };
    const check = async () => {
      const approved = await current();
      if (!approved) {
        throw new Error('Local attachment account changed');
      }
    };
    const namespace = await binaryNamespace(scope);
    return { userId, deviceId, scope, namespace, current, check, signal };
  };

  const sameOwner = (lease, expected) =>
    !expected ||
    (lease.userId === expected.userId && lease.deviceId === expected.deviceId);

  const lookup = (lease, checksum) =>
    findProductRecord(storage, checksum, {
      entity: ENTITY,
      scope: lease.scope,
    });

  const localReference = ({ namespace }, { checksum: digest, size }) => ({
    namespace,
    hash: 'sha256',
    digest,
    size,
  });

  const available = async (lease, file) => {
    const expected = localReference(lease, file);
    const record = await lookup(lease, file.checksum);
    const ref = record?.data.binary;
    if (
      ref?.namespace !== expected.namespace ||
      ref.digest !== expected.digest ||
      ref.size !== expected.size
    ) {
      return null;
    }
    const present = await binary.has(ref);
    const current = await lease.current();
    return present && current ? ref : null;
  };

  const reference = async (input) => {
    const file = fileOf(input);
    const lease = file ? await owner() : null;
    return lease ? available(lease, file) : null;
  };
  const has = async (input) => Boolean(await reference(input));

  const storeReference = async (lease, file, ref) => {
    await lease.check();
    const { scope, signal } = lease;
    const id = productId(ENTITY, scope, file.checksum);
    const data = productData(ENTITY, file.checksum, {
      checksum: file.checksum,
      binary: ref,
    });
    const revision = await storage.set(id, data, {
      entity: ENTITY,
      scope,
      sync: 'local',
      signal,
    });
    if (!revision) throw new Error('Local attachment changed');
    return ref;
  };

  const pipe = async (draft, source, length, lease) => {
    const input = source instanceof Blob ? source.stream() : source;
    const writer = draft.writer({ signal: lease.signal }).getWriter();
    try {
      for await (const bytes of readChunks(input, length, {
        check: lease.check,
      })) {
        await writer.write(bytes);
      }
      await writer.close();
    } catch (error) {
      await writer.abort(error).catch(report);
      throw error;
    } finally {
      writer.releaseLock();
    }
  };

  const put = async (input, source, expected) => {
    const file = fileOf(input);
    if (!file) throw new Error('Invalid local attachment');
    if (writes >= WRITE_LIMIT) {
      throw new Error('Local attachment storage is busy');
    }
    writes++;
    try {
      const lease = await owner();
      if (!lease || !sameOwner(lease, expected)) {
        throw new Error('Local attachment account changed');
      }
      const { namespace, signal } = lease;
      const draft = await binary.open({ namespace, size: file.size, signal });
      const cancel = () => stopStream(source);
      signal?.addEventListener('abort', cancel, { once: true });
      let verified = false;
      try {
        await pipe(draft, source, file.size, lease);
        await draft.seal({
          signal,
          authorize: async ({ hash, digest }) => {
            await lease.check();
            if (hash !== 'sha256' || digest !== file.checksum) {
              throw new Error('File does not match its checksum');
            }
            verified = true;
            return true;
          },
          published: (ref) => storeReference(lease, file, ref),
        });
        return true;
      } finally {
        signal?.removeEventListener('abort', cancel);
        await draft.close();
        if (!verified) {
          await binary.discard({ namespace, id: draft.id }).catch(report);
        }
      }
    } finally {
      writes--;
    }
  };

  const receive = async (input, options, transfer) => {
    const { id } = input ?? {};
    const file = fileOf(input);
    const lease = file ? await owner() : null;
    if (!lease || typeof id !== 'string') return false;
    if (await available(lease, file)) return true;
    const signals = [options.signal, lease.signal].filter(Boolean);
    const signal = AbortSignal.any(signals);
    const destination = localReference(lease, file);
    const published = (ref) => storeReference(lease, file, ref);
    const download = () =>
      transfer({ id, ...file }, { destination, signal, published });
    if (transfer !== fetchRemote) return Boolean(await download());
    for (let attempt = 0; ; attempt++) {
      try {
        return Boolean(await download());
      } catch (error) {
        const wait = retryDelay(error, attempt);
        if (wait === 0) throw error;
        await waitForBinary(signal, delay(wait));
        await lease.check();
      }
    }
  };

  const fetch = (input, options = {}) =>
    fetchRemote ? receive(input, options, fetchRemote) : false;

  const useBytes = async (lease, file, range, use) => {
    const ref = await available(lease, file);
    if (!ref) throw missing();
    const reader = readers.open(
      file.checksum,
      [range.signal, lease.signal],
      (signal) => readRange(binary, ref, { ...range, signal }),
    );
    try {
      const read = async function* () {
        for await (const bytes of reader.bytes) {
          reader.signal.throwIfAborted();
          await lease.check();
          yield bytes;
        }
      };
      return await use(read(), reader.signal);
    } finally {
      await reader.close();
    }
  };

  const stream = async (input, options, use) => {
    const file = fileOf(input);
    const lease = file ? await owner() : null;
    if (!lease) throw missing();
    return useBytes(lease, file, rangeOf(file.size, options), use);
  };

  const clear = async (checksums, expected) => {
    const lease = await owner();
    if (!lease || !sameOwner(lease, expected)) return;
    const references = [];
    for (const checksum of new Set(checksums)) {
      if (!isHex64(checksum)) continue;
      const record = await lookup(lease, checksum);
      if (!record) continue;
      await readers.cancel(checksum);
      await lease.check();
      const removed = await storage.delete(record.recordId, {
        entity: ENTITY,
        scope: lease.scope,
        revision: record.revision,
        signal: lease.signal,
        sync: 'local',
      });
      const ref = record.data.binary;
      if (removed && ref?.namespace === lease.namespace) {
        references.push(ref);
      }
    }
    if (references.length > 0) {
      await storage.collectBinary(lease.namespace, {
        references,
        signal: lease.signal,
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
        await stopStream(source);
        throw error;
      }
    },

    download: async (input, context) => {
      const file = fileOf(input);
      if (!file || typeof input.id !== 'string') throw missing();
      const range = rangeOf(file.size, input);
      const target = context.createStream(
        file.checksum,
        range.length,
        input.id,
      );
      const control = new AbortController();
      const stop = () => control.abort();
      target.on('close', stop);
      try {
        await stream(
          file,
          { ...range, signal: control.signal },
          (source, signal) =>
            sendBytes(target, source, { length: range.length, signal }),
        );
        return { id: target.id, size: range.length };
      } catch (error) {
        await stopStream(target);
        throw error;
      } finally {
        target.off('close', stop);
      }
    },

    fetch,

    have: async (input) => {
      const { files } = input ?? {};
      if (!Array.isArray(files)) return [];
      const lease = await owner();
      if (!lease) return [];
      const result = [];
      for (const input of files.slice(0, HAVE_LIMIT)) {
        const file = fileOf(input);
        if (!file) continue;
        if (await available(lease, file)) result.push(file.checksum);
      }
      const approved = await lease.current();
      return approved ? result : [];
    },
  });

  return { has, reference, hostedReference, put, clear, stream, receive };
};

export { createLocalAttachments, hostedReference };
