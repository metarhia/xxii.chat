import { MAX_CHUNK, TAG_BYTES, blobIdOf } from './file-manifest.js';
import { isBlobId } from './file-operation.js';
import { isDeviceId } from './ids.js';
import { isScope } from './scopes.js';

const TIMEOUT = 20_000;
const MAX_IDS = 256;
const MAX_PENDING = 64;
const MAX_DEVICE_PENDING = 8;
const MAX_REACHABLE = 64;
const MAX_TRANSFERS = 4;
const MAX_INVENTORIES = 16;
const BLOCK = 256 * 1024;
const MAX_BLOB = MAX_CHUNK + TAG_BYTES;

const validIds = (ids) =>
  Array.isArray(ids) &&
  ids.length <= MAX_IDS &&
  ids.every(isBlobId) &&
  new Set(ids).size === ids.length;

const validStream = (id) =>
  typeof id === 'string' && id.length > 0 && id.length <= 128;

const validSize = (size) =>
  Number.isSafeInteger(size) && size > 0 && size <= MAX_BLOB;

const failure = (code) => Object.assign(new Error(code), { code });

const stop = (stream, report) => {
  try {
    Promise.resolve(stream.terminate()).catch(report);
  } catch (error) {
    report(error);
  }
};

const createFileLinks = ({
  proxy,
  authorize,
  referenced,
  blobs,
  report = () => {},
}) => {
  const pending = new Map();
  const outgoing = new Set();
  const watched = new WeakSet();
  let reachable = new Set();
  let leader = null;
  let receiving = 0;
  let inventories = 0;

  const reachableFrom = (client, device) =>
    client !== null && leader === client && reachable.has(device);

  const allowed = async (client, device, scope) => {
    if (!reachableFrom(client, device)) return false;
    const verified = await authorize(device, scope);
    return verified === true && reachableFrom(client, device);
  };

  const settle = (entry, result) => {
    if (pending.get(entry.request) !== entry) return false;
    pending.delete(entry.request);
    clearTimeout(entry.timer);
    entry.signal?.removeEventListener('abort', entry.abort);
    if (result instanceof Error) {
      if (entry.stream?.streaming) stop(entry.stream, report);
      entry.reject(result);
    } else {
      entry.resolve(result);
    }
    return true;
  };

  const drop = () => {
    for (const entry of pending.values()) {
      if (!reachableFrom(entry.client, entry.device)) {
        settle(entry, failure('file/peer-gone'));
      }
    }
    for (const transfer of outgoing) {
      if (!reachableFrom(transfer.client, transfer.device)) transfer.cancel();
    }
  };

  const setReachable = (devices, client) => {
    if (!Array.isArray(devices) || typeof client?.emit !== 'function') {
      return;
    }
    leader = client;
    reachable = new Set(devices.slice(0, MAX_REACHABLE).filter(isDeviceId));
    if (!watched.has(client)) {
      watched.add(client);
      client.on('close', () => {
        if (leader !== client) return;
        leader = null;
        reachable = new Set();
        drop();
      });
    }
    drop();
  };

  const request = async (device, scope, fields, signal) => {
    signal?.throwIfAborted();
    const client = leader;
    if (!isDeviceId(device) || !isScope(scope)) throw failure('file/scope');
    const verified = await allowed(client, device, scope);
    signal?.throwIfAborted();
    if (!verified) throw failure('file/peer-gone');
    let count = 0;
    for (const entry of pending.values()) {
      if (entry.device === device) count++;
    }
    if (pending.size >= MAX_PENDING || count >= MAX_DEVICE_PENDING) {
      throw failure('file/peer-busy');
    }
    const request = crypto.randomUUID();
    const message = { request, device, scope, ...fields };
    return new Promise((resolve, reject) => {
      const entry = {
        ...message,
        client,
        resolve,
        reject,
        stream: null,
        signal,
      };
      entry.abort = () => {
        const problem = signal.reason;
        settle(
          entry,
          problem instanceof Error ? problem : failure('file/cancelled'),
        );
      };
      entry.timer = setTimeout(() => {
        settle(entry, failure('file/peer-timeout'));
      }, TIMEOUT);
      pending.set(request, entry);
      signal?.addEventListener('abort', entry.abort, { once: true });
      Promise.resolve()
        .then(async () => {
          if (pending.get(request) === entry) {
            await client.emit('peerfiles/request', message);
          }
        })
        .catch((error) => settle(entry, error));
    });
  };

  const match = (input, context) => {
    const { request, device, scope } = input ?? {};
    const entry = pending.get(request);
    if (
      !entry ||
      entry.client !== context?.client ||
      entry.device !== device ||
      entry.scope !== scope ||
      !reachableFrom(entry.client, device)
    ) {
      return null;
    }
    return entry;
  };

  const check = async (entry) => {
    if (pending.get(entry.request) !== entry) throw failure('file/peer-gone');
    const verified = await allowed(entry.client, entry.device, entry.scope);
    if (!verified || pending.get(entry.request) !== entry) {
      throw failure('file/peer-gone');
    }
  };

  const replyHave = async (input, context) => {
    const entry = match(input, context);
    if (!entry?.ids || !validIds(input.ids)) return false;
    const requested = new Set(entry.ids);
    if (!input.ids.every((id) => requested.has(id))) return false;
    try {
      await check(entry);
      return settle(entry, input.ids.slice());
    } catch (error) {
      settle(entry, error);
      return false;
    }
  };

  const receive = async (entry, input) => {
    if (!validSize(input.size)) throw failure('file/peer-size');
    const bytes = new Uint8Array(input.size);
    let offset = 0;
    for await (const block of input) {
      await check(entry);
      if (
        !(block instanceof Uint8Array) ||
        block.length > bytes.length - offset
      ) {
        throw failure('file/peer-size');
      }
      bytes.set(block, offset);
      offset += block.length;
    }
    if (offset !== bytes.length) throw failure('file/peer-size');
    const id = await blobIdOf(bytes);
    if (id !== entry.id) throw failure('file/blob-id');
    await check(entry);
    return bytes;
  };

  const replyGet = async (input, context) => {
    const streamId = input?.stream;
    let readable = null;
    if (validStream(streamId)) {
      try {
        readable = context.getStream(streamId);
      } catch {
        return false;
      }
    }
    const entry = match(input, context);
    let active = false;
    try {
      if (!entry?.id || input.id !== entry.id || entry.stream) return false;
      if (!readable && streamId !== undefined) return false;
      if (readable) {
        if (receiving >= MAX_TRANSFERS) {
          settle(entry, failure('file/peer-busy'));
          return false;
        }
        receiving++;
        active = true;
        entry.stream = readable;
      }
      await check(entry);
      const bytes = readable ? await receive(entry, readable) : null;
      return settle(entry, bytes);
    } catch (error) {
      settle(entry, error);
      return false;
    } finally {
      if (active) receiving--;
      if (readable?.streaming) stop(readable, report);
    }
  };

  const references = async (client, device, scope) => {
    if (!isDeviceId(device) || !isScope(scope)) return null;
    const permitted = await allowed(client, device, scope);
    if (!permitted) return null;
    const own = await referenced(scope);
    if (own?.scope !== scope || !own.ids) return null;
    const verified = await allowed(client, device, scope);
    return verified ? own.ids : null;
  };

  const serveHave = async (input, context) => {
    const { device, scope, ids } = input ?? {};
    if (!validIds(ids) || inventories >= MAX_INVENTORIES) return { ids: [] };
    inventories++;
    try {
      const own = await references(context?.client, device, scope);
      if (!own) return { ids: [] };
      const present = ids.filter((id) => own.has(id) && blobs.has(id, scope));
      return { ids: present };
    } finally {
      inventories--;
    }
  };

  const send = async (transfer, stream, bytes, start, end) => {
    const { client, device, scope, cancel } = transfer;
    try {
      for (let offset = start; offset < end; offset += BLOCK) {
        const verified = await allowed(client, device, scope);
        if (!outgoing.has(transfer) || !verified) {
          throw failure('file/peer-gone');
        }
        const part = bytes.subarray(offset, Math.min(offset + BLOCK, end));
        if (!stream.write(part)) await stream.drain();
      }
      const live = await allowed(client, device, scope);
      if (!outgoing.has(transfer) || !live) {
        throw failure('file/peer-gone');
      }
      stream.end();
    } catch (error) {
      cancel();
      report(error);
    } finally {
      clearTimeout(transfer.timer);
      outgoing.delete(transfer);
    }
  };

  const serveGet = async (input, context) => {
    const { device, scope, id, offset = 0 } = input ?? {};
    const streamId = input?.stream;
    if (
      !isBlobId(id) ||
      !validStream(streamId) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      outgoing.size >= MAX_TRANSFERS
    ) {
      return null;
    }
    const client = context?.client;
    const transfer = { client, device, scope };
    transfer.cancel = () => outgoing.delete(transfer);
    outgoing.add(transfer);
    let started = false;
    try {
      const own = await references(client, device, scope);
      if (!own?.has(id) || !blobs.has(id, scope)) return null;
      const bytes = await blobs.read(id, { verify: false }, scope);
      if (!(bytes instanceof Uint8Array) || !validSize(bytes.length)) {
        return null;
      }
      const { length = bytes.length - offset } = input;
      if (!validSize(length) || length > bytes.length - offset) return null;
      const digest = await blobIdOf(bytes);
      if (digest !== id) return null;
      const current = await references(client, device, scope);
      if (!current?.has(id) || !outgoing.has(transfer)) return null;
      const stream = context.createStream('ciphertext', length, streamId);
      transfer.cancel = () => {
        if (!outgoing.delete(transfer)) return;
        clearTimeout(transfer.timer);
        stop(stream, report);
      };
      transfer.timer = setTimeout(transfer.cancel, TIMEOUT);
      started = true;
      send(transfer, stream, bytes, offset, offset + length).catch(report);
      return { size: length, total: bytes.length, offset };
    } finally {
      if (!started) outgoing.delete(transfer);
    }
  };

  const peer = {
    have: (device, scope, ids) => {
      if (!validIds(ids)) throw failure('file/peer-ids');
      return request(device, scope, { ids: ids.slice() });
    },
    get: (device, scope, id, signal) => {
      if (!isBlobId(id)) throw failure('file/blob-id');
      return request(device, scope, { id }, signal);
    },
  };

  proxy.register('peerfiles', { replyHave, replyGet, serveHave, serveGet });
  return { peer, devices: () => [...reachable], setReachable };
};

export { createFileLinks };
