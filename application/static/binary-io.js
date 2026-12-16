import { digest } from './globalstorage.js';

const WRITE_BLOCK = 4 * 1024 * 1024;

const MAX_NAMESPACES = 256;
const namespaces = new Map();

const binaryNamespace = (scope) => {
  let namespace = namespaces.get(scope);
  if (namespace) return namespace;
  namespace = digest('xxii:binary:namespace:1', scope);
  if (namespaces.size >= MAX_NAMESPACES) {
    namespaces.delete(namespaces.keys().next().value);
  }
  namespaces.set(scope, namespace);
  return namespace;
};

const bodyKeyOf = (namespace) =>
  namespace.startsWith('protected-') ? 'xxii-protected-bodies' : null;

const draftKey = async (scope, id, options = {}) => {
  const namespace = await (options.namespace ?? binaryNamespace(scope));
  const hash = await digest('xxii:binary:draft:1', [scope, id]);
  const body = [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `4${hash.slice(13, 16)}`,
    `8${hash.slice(17, 20)}`,
    hash.slice(20, 32),
  ].join('-');
  return { ...options, namespace, id: body };
};

const withDraft = async (binary, scope, id, use, options = {}) => {
  const key = await draftKey(scope, id, options);
  let draft;
  try {
    draft = await binary.open(key);
  } catch (error) {
    if (error.code === 'ENOTFOUND') return null;
    throw error;
  }
  try {
    return await use(draft, key);
  } finally {
    await draft.close();
  }
};

const binaryId = ({ hash, digest }) => `${hash}-${digest}`;

const markCandidate = (candidates, ref) => {
  const refs = candidates.get(ref.namespace) ?? new Map();
  refs.set(binaryId(ref), ref);
  candidates.set(ref.namespace, refs);
};

const collectCandidates = async (storage, candidates, signal) => {
  for (const [namespace, refs] of candidates) {
    await storage.collectBinary(namespace, {
      references: refs.values(),
      signal,
    });
  }
};

const readRange = async function* (binary, reference, options = {}) {
  const { offset, length, pending, signal } = options;
  signal?.throwIfAborted();
  const { namespace, id, recover = false } = reference;
  const reader = pending
    ? await binary.open({ namespace, id, recover, existing: true, signal })
    : await binary.openSealed(reference);
  try {
    yield* reader.stream(offset, length, { signal });
  } finally {
    await reader.close();
  }
};

const invalidLength = () => {
  throw new Error('Invalid binary stream length');
};

const readChunks = async function* (
  source,
  length,
  { check, invalid = invalidLength } = {},
) {
  let remaining = length;
  for await (const part of source) {
    await check?.(part);
    if (!(part instanceof Uint8Array) || part.length > remaining) {
      invalid('range');
    }
    remaining -= part.length;
    yield part;
  }
  if (remaining !== 0) invalid('length');
};

const readBlocks = async function* (
  source,
  length,
  { blockSize = length, check, invalid } = {},
) {
  let remaining = length;
  let filled = 0;
  let block = new Uint8Array(Math.min(blockSize, remaining));
  for await (const part of readChunks(source, length, { check, invalid })) {
    let start = 0;
    while (start < part.length) {
      const count = Math.min(part.length - start, block.length - filled);
      block.set(part.subarray(start, start + count), filled);
      filled += count;
      start += count;
      remaining -= count;
      if (filled === block.length) {
        yield block;
        block = new Uint8Array(Math.min(blockSize, remaining));
        filled = 0;
      }
    }
  }
};

const readBytes = async (source, length, check) => {
  let bytes;
  for await (const block of readBlocks(source, length, { check })) {
    bytes = block;
  }
  return bytes ?? new Uint8Array(0);
};

const writeBytes = async (file, bytes, offset, options = {}) => {
  const { signal, check, overwrite } = options;
  let size = offset;
  for (let start = 0; start < bytes.length; start += WRITE_BLOCK) {
    await check?.();
    const progress = await file.write(
      bytes.subarray(start, start + WRITE_BLOCK),
      offset + start,
      { signal, overwrite },
    );
    size = progress.length;
  }
  return size;
};

const stopStream = async (stream) => {
  try {
    await stream.terminate();
  } catch {
    return undefined;
  }
};

const waitForBinary = async (signal, work) => {
  if (!signal) return work;
  const stopped = Promise.withResolvers();
  const stop = () => stopped.reject(signal.reason);
  if (signal.aborted) stop();
  else signal.addEventListener('abort', stop, { once: true });
  try {
    return await Promise.race([work, stopped.promise]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
};

const sendBytes = async (stream, source, options) => {
  const { length, check, finish, signal } = options;
  const closed = new AbortController();
  const active = signal
    ? AbortSignal.any([signal, closed.signal])
    : closed.signal;
  const close = () => closed.abort();
  stream.on('close', close);
  let sent = 0;
  try {
    for await (const bytes of readChunks(source, length)) {
      active.throwIfAborted();
      await check?.(sent);
      active.throwIfAborted();
      if (!stream.write(bytes)) {
        await waitForBinary(active, stream.toPromise('drain'));
      }
      sent += bytes.byteLength;
    }
    await finish?.();
    active.throwIfAborted();
    stream.end();
  } catch (error) {
    await stopStream(stream);
    throw error;
  } finally {
    stream.off('close', close);
  }
};

const binaryReaders = () => {
  const readers = new Map();
  const track = (id, signals, cleanup) => {
    const abort = new AbortController();
    const signal = AbortSignal.any([abort.signal, ...signals.filter(Boolean)]);
    const active = readers.get(id) ?? new Set();
    readers.set(id, active);
    let close;
    const stop = () => {
      abort.abort();
      close ??= Promise.resolve()
        .then(cleanup)
        .catch(() => {})
        .finally(() => {
          active.delete(stop);
          if (active.size === 0) readers.delete(id);
        });
      return close;
    };
    active.add(stop);
    return { signal, close: stop };
  };
  const open = (id, signals, source) => {
    const state = { bytes: null };
    const opened = track(id, signals, () => state.bytes?.return());
    const { signal, close: stop } = opened;
    const bytes = source(signal);
    state.bytes = bytes;
    const read = async function* (check) {
      try {
        for await (const block of bytes) {
          await check();
          signal.throwIfAborted();
          yield block;
        }
      } finally {
        await stop();
      }
    };
    return { bytes, signal, close: stop, read };
  };
  const cancel = (id) =>
    Promise.allSettled(Array.from(readers.get(id) ?? [], (stop) => stop()));
  return { open, track, cancel };
};

// Concurrent grants may share the same temporary content-addressed body.
const leasedBinarySources = (binary, report) => {
  const active = new Map();
  const acquire = async (namespace, digest, prepare) => {
    const key = `${namespace}/${digest}`;
    let entry = active.get(key);
    if (entry?.closing) {
      await entry.closing;
      return acquire(namespace, digest, prepare);
    }
    if (!entry) {
      entry = {
        users: 0,
        promise: Promise.resolve().then(prepare),
        closing: null,
      };
      active.set(key, entry);
    }
    entry.users++;
    let released = false;
    const close = () => {
      if (released) return entry.closing;
      released = true;
      if (--entry.users) return null;
      entry.closing = entry.promise
        .then((ref) => ref && binary.remove(ref))
        .catch(report)
        .finally(() => active.delete(key));
      return entry.closing;
    };
    try {
      const reference = await entry.promise;
      if (!reference) {
        await close();
        return null;
      }
      return { reference, close };
    } catch (error) {
      await close();
      throw error;
    }
  };
  return acquire;
};

export {
  WRITE_BLOCK,
  binaryNamespace,
  bodyKeyOf,
  draftKey,
  withDraft,
  binaryId,
  markCandidate,
  collectCandidates,
  readRange,
  readChunks,
  readBlocks,
  readBytes,
  writeBytes,
  stopStream,
  sendBytes,
  waitForBinary,
  binaryReaders,
  leasedBinarySources,
};
