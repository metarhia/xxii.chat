import { coded } from './canonical.js';
import { MAX_CHUNK, TAG_BYTES, blobIdOf } from './file-manifest.js';
import { isChat } from './chat-entry.js';
import { isDeviceId, isHex64, isRandomId, isUserId } from './ids.js';
import { isScope } from './scopes.js';
import {
  binaryNamespace,
  leasedBinarySources,
  readBytes,
  writeBytes,
} from './binary-io.js';

const TIMEOUT = 20_000;
const MAX_IDS = 256;
const MAX_PENDING = 64;
const MAX_DEVICE_PENDING = 8;
const MAX_REACHABLE = 64;
const MAX_TRANSFERS = 4;
const MAX_INVENTORIES = 16;
const MAX_BLOB = MAX_CHUNK + TAG_BYTES;

const validIds = (ids) =>
  Array.isArray(ids) &&
  ids.length <= MAX_IDS &&
  ids.every(isHex64) &&
  new Set(ids).size === ids.length;

const validSize = (size) =>
  Number.isSafeInteger(size) && size > 0 && size <= MAX_BLOB;

const isFileScope = (scope) => isScope(scope) || isChat(scope);

const isLinked = (item) => isDeviceId(item?.deviceId) && isUserId(item.userId);

const isEntry = (entry) =>
  isFileScope(entry?.scope) &&
  isRandomId(entry.operation) &&
  isHex64(entry.blob);

const entryOf = ({ scope, operation, blob }) => ({ scope, operation, blob });

const createFileLinks = ({
  proxy,
  authorize,
  blobs,
  storage,
  transfer,
  report = () => {},
}) => {
  const pending = new Map();
  const outgoing = new Set();
  const watched = new WeakSet();
  let reachable = new Map();
  let leader = null;
  const acquire = leasedBinarySources(storage.binary, report);
  let inventories = 0;

  const reachableFrom = (client, device) =>
    client !== null && leader === client && reachable.has(device);

  const allowed = async (client, device, entry) => {
    if (!reachableFrom(client, device)) return false;
    const userId = reachable.get(device);
    const verified = await authorize({ device, userId, ...entry });
    const isSame = reachable.get(device) === userId;
    return verified === true && isSame && reachableFrom(client, device);
  };

  const settle = (entry, result) => {
    if (pending.get(entry.request) !== entry) return false;
    pending.delete(entry.request);
    clearTimeout(entry.timer);
    entry.signal?.removeEventListener('abort', entry.abort);
    if (result instanceof Error) {
      entry.reject(result);
    } else {
      entry.resolve(result);
    }
    return true;
  };

  const drop = () => {
    for (const entry of pending.values()) {
      if (!reachableFrom(entry.client, entry.device)) {
        settle(entry, coded('file/peer-gone'));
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
    const linked = devices.slice(0, MAX_REACHABLE).filter(isLinked);
    reachable = new Map(linked.map((item) => [item.deviceId, item.userId]));
    if (!watched.has(client)) {
      watched.add(client);
      client.on('close', () => {
        if (leader !== client) return;
        leader = null;
        reachable = new Map();
        drop();
      });
    }
    drop();
  };

  const request = async (device, entry, fields, signal) => {
    signal?.throwIfAborted();
    const client = leader;
    if (!isDeviceId(device) || !isEntry(entry)) throw coded('file/scope');
    const verified = await allowed(client, device, entry);
    signal?.throwIfAborted();
    if (!verified) throw coded('file/peer-gone');
    let count = 0;
    for (const entry of pending.values()) {
      if (entry.device === device) count++;
    }
    if (pending.size >= MAX_PENDING || count >= MAX_DEVICE_PENDING) {
      throw coded('file/peer-busy');
    }
    const request = crypto.randomUUID();
    const message = { request, device, ...entryOf(entry), ...fields };
    return new Promise((resolve, reject) => {
      const entry = {
        ...message,
        client,
        resolve,
        reject,
        signal,
      };
      entry.abort = () => {
        const problem = signal.reason;
        settle(
          entry,
          problem instanceof Error ? problem : coded('file/cancelled'),
        );
      };
      entry.timer = setTimeout(() => {
        settle(entry, coded('file/peer-timeout'));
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
    const { request, device, scope, operation, blob } = input ?? {};
    const entry = pending.get(request);
    if (
      !entry ||
      entry.client !== context?.client ||
      entry.device !== device ||
      entry.scope !== scope ||
      entry.operation !== operation ||
      entry.blob !== blob ||
      !reachableFrom(entry.client, device)
    ) {
      return null;
    }
    return entry;
  };

  const check = async (entry) => {
    if (pending.get(entry.request) !== entry) throw coded('file/peer-gone');
    const target = entryOf(entry);
    const verified = await allowed(entry.client, entry.device, target);
    if (!verified || pending.get(entry.request) !== entry) {
      throw coded('file/peer-gone');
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

  const permits = (client, device, entry) =>
    isDeviceId(device) && isEntry(entry)
      ? allowed(client, device, entryOf(entry))
      : false;

  const routeOf = ({ scope, operation, blob }) => ({
    chat: scope,
    operation,
    blob,
  });

  const serveHave = async (input, context) => {
    const { device, ids } = input ?? {};
    if (!validIds(ids) || inventories >= MAX_INVENTORIES) return { ids: [] };
    inventories++;
    try {
      const { client, signal } = context ?? {};
      const isAllowed = await permits(client, device, input);
      if (!isAllowed) return { ids: [] };
      const present = [];
      for (const id of ids) {
        signal?.throwIfAborted();
        const isHeld = await blobs.has(routeOf(input), id);
        if (isHeld) present.push(id);
      }
      const verified = await permits(client, device, input);
      signal?.throwIfAborted();
      return { ids: verified ? present : [] };
    } finally {
      inventories--;
    }
  };

  const stage = async (namespace, bytes) => {
    const draft = await storage.binary.open({ namespace, size: bytes.length });
    try {
      await writeBytes(draft, bytes, 0);
      return await draft.seal();
    } finally {
      await draft.close();
      await storage.binary.discard({ namespace, id: draft.id }).catch(report);
    }
  };

  const openTransfer = async (input, context) => {
    const { device, scope, id } = input ?? {};
    if (!isHex64(id) || outgoing.size >= MAX_TRANSFERS) return null;
    if (!isEntry(input)) return null;
    const route = routeOf(input);
    const { client } = context;
    const controller = new AbortController();
    const cancel = () => controller.abort(coded('file/peer-gone'));
    const task = { client, device, cancel };
    const timeout = AbortSignal.timeout(TIMEOUT);
    const signals = [controller.signal, timeout, context.signal];
    const signal = AbortSignal.any(signals.filter(Boolean));
    outgoing.add(task);
    let done = false;
    let source;
    const authorize = async () => {
      signal.throwIfAborted();
      const permitted = await permits(client, device, input);
      if (!permitted) return false;
      const present = await blobs.has(route, id);
      signal.throwIfAborted();
      return present;
    };
    const dispose = () => {
      outgoing.delete(task);
      source?.close();
    };
    try {
      const permitted = await authorize();
      if (!permitted) return null;
      const bytes = await blobs.read(route, id);
      if (!(bytes instanceof Uint8Array) || !validSize(bytes.length)) {
        return null;
      }
      const blobId = await blobIdOf(bytes);
      if (blobId !== id) return null;
      const namespace = await binaryNamespace(`peer-source:${scope}`);
      source = await acquire(namespace, id, () => stage(namespace, bytes));
      const verified = await authorize();
      if (!verified) return null;
      const result = transfer.offer(client, source.reference, {
        signal,
        authorize,
        dispose,
      });
      done = Boolean(result);
      return result;
    } finally {
      if (!done) dispose();
    }
  };

  const get = async (device, route, id, requested) => {
    const entry = { scope: route.chat, ...route };
    if (!isEntry(entry) || !isHex64(id)) throw coded('file/blob-id');
    const { scope } = entry;
    const client = leader;
    const controller = new AbortController();
    const cancel = () => controller.abort(coded('file/peer-gone'));
    const task = { client, device, cancel };
    const signal = requested
      ? AbortSignal.any([requested, controller.signal])
      : controller.signal;
    const authorize = () => allowed(client, device, entryOf(entry));
    const check = async () => {
      const permitted = await authorize();
      if (!permitted) throw coded('file/peer-gone');
    };
    await check();
    const namespace = await binaryNamespace(`peer-receive:${scope}`);
    let data;
    let target;
    const published = async (reference) => {
      await check();
      const reader = await storage.binary.openSealed(reference);
      try {
        data = await readBytes(
          reader.stream(0, reference.size, { signal }),
          reference.size,
        );
        const blobId = await blobIdOf(data);
        if (blobId !== id) throw coded('file/blob-id');
      } finally {
        await reader.close();
      }
    };
    outgoing.add(task);
    try {
      const result = await transfer.download({
        client,
        device,
        signal,
        authorize,
        published,
        retainPartial: false,
        resource: { kind: 'protected', ...entryOf(entry), id },
        destination: (reference) => {
          if (!validSize(reference.size)) throw coded('file/peer-size');
          target = { ...reference, namespace };
          return target;
        },
        check,
      });
      return result ? data : null;
    } finally {
      outgoing.delete(task);
      if (target) await storage.binary.remove(target).catch(() => {});
    }
  };

  const peer = {
    have: (device, route, ids) => {
      if (!validIds(ids)) throw coded('file/peer-ids');
      const entry = { scope: route.chat, ...route };
      return request(device, entry, { ids: ids.slice() });
    },
    get,
  };

  proxy.register('peerfiles', { replyHave, serveHave, openTransfer });
  const close = () => {
    leader = null;
    reachable = new Map();
    drop();
  };

  const devices = () => [...reachable.keys()];

  return { peer, devices, setReachable, close };
};

export { createFileLinks };
