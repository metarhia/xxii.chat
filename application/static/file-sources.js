import { coded } from './canonical.js';
import { blobIdOf } from './file-manifest.js';

const PEER_WAIT_MS = 5000;

const isSameRoute = (a, b) =>
  a.chat === b.chat &&
  a.operation === b.operation &&
  a.blob === b.blob &&
  a.token === b.token;

const createShared = () => {
  const entries = new Map();

  const forget = (entry) => {
    if (entries.get(entry.key) === entry) entries.delete(entry.key);
  };

  const start = (key, data, task) => {
    const controller = new AbortController();
    const entry = { key, data, controller, count: 0, promise: null };
    entry.promise = task(controller.signal, data).finally(() => forget(entry));
    entry.promise.catch(() => {});
    entries.set(key, entry);
    return entry;
  };

  const join = (entry, signal) =>
    new Promise((resolve, reject) => {
      entry.count++;
      const quit = () => {
        entry.count--;
        if (entry.count === 0) {
          forget(entry);
          entry.controller.abort(signal.reason);
        }
        reject(signal.reason);
      };
      const settle = (done) => (value) => {
        signal?.removeEventListener('abort', quit);
        done(value);
      };
      if (signal?.aborted) return void quit();
      signal?.addEventListener('abort', quit, { once: true });
      entry.promise.then(settle(resolve), settle(reject));
    });

  return { get: (key) => entries.get(key) ?? null, start, join };
};

const createSources = ({ node, peers = () => [] }) => {
  const shared = createShared();

  const fromPeers = async (route, id, signal, patience) => {
    for (const peer of peers(route)) {
      if (patience.aborted) return null;
      signal.throwIfAborted();
      try {
        const asked = AbortSignal.any([signal, patience]);
        const bytes = await peer.get(route, id, asked);
        if (!bytes) continue;
        const actual = await blobIdOf(bytes);
        if (actual === id) return bytes;
        peer.refuse?.(route, id);
      } catch (error) {
        if (signal.aborted) throw error;
      }
    }
    return null;
  };

  const fromNode = async (route, id, options) => {
    try {
      const bytes = await node(route, id, options);
      return { bytes, error: null };
    } catch (error) {
      if (options.signal.aborted) throw error;
      return { bytes: null, error };
    }
  };

  const failed = (error) => {
    if (error && error.away !== true) throw error;
    throw Object.assign(coded('file/unavailable'), { away: error !== null });
  };

  const patiently = async (route, id, signal, data) => {
    const patience = AbortSignal.any([data.hurry.signal, data.timeout]);
    const early = await fromPeers(route, id, signal, patience);
    if (early) return early;
    const found = await fromNode(route, id, { signal, onWait: data.onWait });
    if (found.bytes) return found.bytes;
    if (!data.hurry.signal.aborted) return failed(found.error);
    // The hurry took it from a viewer that may have been giving it
    const again = AbortSignal.timeout(PEER_WAIT_MS);
    const late = await fromPeers(route, id, signal, again);
    return late ?? failed(found.error);
  };

  const urgently = async (route, id, signal, data) => {
    const busy = new AbortController();
    const quick = { signal: AbortSignal.any([signal, busy.signal]) };
    quick.onWait = () => busy.abort();
    const first = await fromNode(route, id, quick).catch((error) => {
      if (signal.aborted) throw error;
      return { bytes: null, error: null };
    });
    if (first.bytes) return first.bytes;
    const patience = AbortSignal.timeout(PEER_WAIT_MS);
    const late = await fromPeers(route, id, signal, patience);
    if (late) return late;
    if (!busy.signal.aborted) return failed(first.error);
    const found = await fromNode(route, id, { signal, onWait: data.onWait });
    return found.bytes ?? failed(found.error);
  };

  const start = (route, id, wait, onWait) => {
    const hurry = new AbortController();
    const timeout = AbortSignal.timeout(Math.max(0, Math.ceil(wait)));
    if (wait <= 0) hurry.abort();
    const task = hurry.signal.aborted ? urgently : patiently;
    const data = { route, hurry, timeout, onWait };
    return shared.start(id, data, (signal) => task(route, id, signal, data));
  };

  return (route, id, options = {}) => {
    const { signal, wait = PEER_WAIT_MS, onWait } = options;
    const own = () => shared.join(start(route, id, wait, onWait), signal);
    const known = shared.get(id);
    if (!known) return own();
    if (wait <= 0) known.data.hurry.abort();
    const joined = shared.join(known, signal);
    if (isSameRoute(known.data.route, route)) return joined;
    return joined.catch((error) => {
      if (signal?.aborted) throw error;
      return own();
    });
  };
};

export { PEER_WAIT_MS, createShared, createSources };
