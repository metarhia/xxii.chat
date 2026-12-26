import { anySignal } from './metautil.js';
import { coded, fail } from './canonical.js';
import { blobIdOf } from './file-manifest.js';
import { createShared } from './file-sources.js';

const AHEAD = 2;
const STORE_BYTES = 96 * 1024 * 1024;
const RETRY_MS = 500;
const NODE_MS = 1000;
const ASK_MS = 2000;
const SILENT = 3;
const PEER_RATE = 256;

const timeFor = (size, base = ASK_MS) => base + size / PEER_RATE;

const createChunkStore = (limit = STORE_BYTES) => {
  const chunks = new Map();
  let bytes = 0;
  const remove = (index) => {
    const found = chunks.get(index);
    if (!found) return;
    chunks.delete(index);
    bytes -= found.length;
  };
  const set = (index, chunk) => {
    remove(index);
    chunks.set(index, chunk);
    bytes += chunk.length;
    for (const oldest of chunks.keys()) {
      if (bytes <= limit || oldest === index) break;
      remove(oldest);
    }
  };
  const get = (index) => {
    const found = chunks.get(index);
    if (!found) return null;
    chunks.delete(index);
    chunks.set(index, found);
    return found;
  };
  return {
    has: (index) => chunks.has(index),
    get,
    set,
    indices: () => [...chunks.keys()],
    count: () => chunks.size,
  };
};

const linkOf = (id, peer) => ({
  id,
  peer,
  full: false,
  asks: 0,
  silent: 0,
  has: new Set(),
  taking: new Map(),
  missing: new Set(),
});

const createFileSwarm = (options) => {
  const { ids, node, give = true, announce = () => {} } = options;
  const { now = Date.now, onDrop = () => {}, askTime = ASK_MS } = options;
  const { sizes = () => 0, cached = () => false } = options;
  const store = options.store ?? createChunkStore();
  const links = new Map();
  const requests = createShared();
  const coming = new Map();
  const waiters = new Set();
  const closing = new AbortController();
  const stats = { node: 0, peers: 0, served: 0 };
  let nodeTime = options.nodeTime ?? NODE_MS;
  let last = '';
  let closed = false;

  const isIndex = (index) =>
    Number.isSafeInteger(index) && index >= 0 && index < ids.length;

  const changed = () => {
    for (const wake of waiters) wake();
  };

  const wait = (signal, time) =>
    new Promise((resolve) => {
      let timer = 0;
      const done = () => {
        clearTimeout(timer);
        waiters.delete(done);
        signal?.removeEventListener('abort', done);
        resolve();
      };
      timer = setTimeout(done, Math.max(0, time));
      waiters.add(done);
      signal?.addEventListener('abort', done, { once: true });
    });

  const isHeld = (link, index) => link.full || link.has.has(index);

  const canSend = (link, index) =>
    link.asks === 0 && !link.missing.has(index) && isHeld(link, index);

  const pick = (index) => {
    const all = [...links.values()];
    const start = all.findIndex(({ id }) => id === last) + 1;
    const ordered = [...all.slice(start), ...all.slice(0, start)];
    return ordered.find((link) => canSend(link, index)) ?? null;
  };

  const isTaking = (link, index) => {
    const since = link.taking.get(index);
    return since !== undefined && now() - since < askTime;
  };

  const isComing = (index) => {
    for (const link of links.values()) {
      const isAsked = link.asks > 0 && isHeld(link, index);
      if (isAsked || isTaking(link, index)) return true;
    }
    return false;
  };

  const isOwn = async (index, bytes) => {
    if (!(bytes instanceof Uint8Array)) return false;
    const id = await blobIdOf(bytes);
    return id === ids[index];
  };

  const drop = (id) => {
    if (!links.delete(id)) return;
    onDrop(id);
    changed();
  };

  const later = (link, index) => {
    link.missing.add(index);
    setTimeout(() => {
      link.missing.delete(index);
      changed();
    }, RETRY_MS);
  };

  const silent = (link, index) => {
    link.silent++;
    if (link.silent >= SILENT) drop(link.id);
    else later(link, index);
  };

  const fromPeer = async (link, index, signal, time, stop = null) => {
    link.asks++;
    last = link.id;
    const allowed = timeFor(sizes(index), askTime);
    const limit = AbortSignal.timeout(Math.ceil(allowed));
    const left = Math.max(1, Math.ceil(time));
    const hurry = time < allowed ? AbortSignal.timeout(left) : null;
    const asked = anySignal(signal, limit, hurry, stop);
    try {
      const bytes = await link.peer.get(index, asked);
      link.silent = 0;
      const isGood = await isOwn(index, bytes);
      if (isGood) stats.peers += bytes.length;
      else if (bytes) drop(link.id);
      else later(link, index);
      return isGood ? bytes : null;
    } catch (error) {
      if (signal.aborted) throw error;
      const isOurs = hurry?.aborted || stop?.aborted;
      if (limit.aborted || !isOurs) silent(link, index);
      return null;
    } finally {
      link.asks--;
      changed();
    }
  };

  const fromViewers = async (index, signal) => {
    for (const link of [...links.values()]) {
      const isAsked = links.has(link.id) && !link.missing.has(index);
      if (!isAsked || !isHeld(link, index)) continue;
      const bytes = await fromPeer(link, index, signal, Infinity);
      if (bytes) return bytes;
    }
    return null;
  };

  const fromNode = async (index, signal) => {
    const local = cached(index);
    if (!local && give) announce({ taking: index });
    const started = now();
    const bytes = await node(index, ids[index], signal);
    if (!bytes) fail('file/unavailable');
    const isGood = await isOwn(index, bytes);
    if (!isGood) fail('file/chunk-hash');
    if (!local) {
      nodeTime = (nodeTime * 3 + now() - started) / 4;
      stats.node += bytes.length;
    }
    return bytes;
  };

  const lastly = async (index, signal) => {
    try {
      const bytes = await fromNode(index, signal);
      return bytes;
    } catch (error) {
      if (signal.aborted) throw error;
      const bytes = await fromViewers(index, signal);
      if (bytes) return bytes;
      throw error;
    }
  };

  const fetch = async (index, signal, data) => {
    if (cached(index)) return lastly(index, signal);
    let left = data.deadline - now();
    while (left > 0) {
      const link = pick(index);
      const stop = data.hurry.signal;
      const bytes = link
        ? await fromPeer(link, index, signal, left, stop)
        : null;
      if (bytes) return bytes;
      if (!link && !isComing(index)) break;
      if (!link) await wait(signal, left);
      signal.throwIfAborted();
      left = data.deadline - now();
    }
    return lastly(index, signal);
  };

  const keep = (index, bytes) => {
    store.set(index, bytes);
    if (give) announce({ have: index });
    changed();
    return bytes;
  };

  const hurry = (data, deadline) => {
    if (deadline >= data.deadline) return;
    data.deadline = deadline;
    if (deadline <= now()) data.hurry.abort();
    changed();
  };

  const load = async (index, signal, budget) => {
    const deadline = now() + budget - nodeTime;
    const early = coming.get(index);
    const patience = deadline - now();
    if (early && patience > 0) {
      await Promise.race([early, wait(signal, patience)]);
    }
    signal?.throwIfAborted();
    const stored = store.get(index);
    if (stored) return stored;
    const known = requests.get(index);
    if (known) {
      hurry(known.data, deadline);
      return requests.join(known, signal);
    }
    const data = { deadline, hurry: new AbortController() };
    if (deadline <= now()) data.hurry.abort();
    const task = (shared) =>
      fetch(index, shared, data).then((bytes) => keep(index, bytes));
    return requests.join(requests.start(index, data, task), signal);
  };

  const ahead = (index) => {
    if (cached(index)) return;
    const isWanted = !store.has(index) && !requests.get(index);
    const link = isWanted && !coming.has(index) ? pick(index) : null;
    if (!link) return;
    const task = fromPeer(link, index, closing.signal, Infinity)
      .then((bytes) => {
        if (bytes && !store.has(index)) keep(index, bytes);
      })
      .catch(() => {})
      .finally(() => coming.delete(index));
    coming.set(index, task);
  };

  const get = (index, { signal, budget = 0 } = {}) => {
    if (closed) return Promise.reject(coded('file/unavailable'));
    if (!isIndex(index)) return Promise.reject(coded('file/chunk'));
    const bytes = store.get(index) ?? load(index, signal, budget);
    const end = Math.min(ids.length, index + 1 + AHEAD);
    for (let next = index + 1; next < end; next++) ahead(next);
    return Promise.resolve(bytes);
  };

  const add = (id, peer) => {
    if (closed || links.has(id)) return;
    links.set(id, linkOf(id, peer));
    changed();
  };

  const listOf = (value) =>
    Array.isArray(value) && value.length <= ids.length
      ? value.filter(isIndex)
      : [];

  const receive = (id, message = {}) => {
    const link = links.get(id);
    if (!link) return false;
    const { have, taking, indices } = message;
    if (isIndex(have)) {
      link.has.add(have);
      link.taking.delete(have);
      link.missing.delete(have);
    }
    if (isIndex(taking)) link.taking.set(taking, now());
    if (Array.isArray(indices)) {
      link.full = message.full === true;
      link.has = new Set(listOf(indices));
    }
    changed();
    return true;
  };

  const serve = (index) => {
    if (closed || !give || !isIndex(index)) return null;
    const bytes = store.get(index);
    if (bytes) stats.served += bytes.length;
    return bytes;
  };

  const state = () => {
    const indices = give ? store.indices() : [];
    return { full: give && store.count() === ids.length, indices };
  };

  const peers = (list) => {
    const online = new Set(list);
    for (const id of [...links.keys()]) {
      if (!online.has(id)) drop(id);
    }
  };

  const close = () => {
    closed = true;
    closing.abort();
    peers([]);
  };

  return { get, add, drop, peers, receive, serve, state, stats, close };
};

export { NODE_MS, SILENT };
export { timeFor };
export { createChunkStore, createFileSwarm };
