import { sha256Hex } from './hash.js';
import { utf8 } from './canonical.js';

const MIN_DELAY = 1000;
const BROWSER_TIMERS = {
  set: (task, delay) => setTimeout(task, delay),
  clear: (id) => clearTimeout(id),
};

const MAX_DELAY = 60000;
const BATCH = 32;
const PAGES = 16;
const PRUNE_AT = 256;
const CACHE_SIZE = 16;
const SERVER = 'server#';
const ENVELOPE_TRIES = 8;
const RETRYABLE = new Set(['protected/quota', 'protected/rate']);
const LAGGING = 'protected/recipient';
const QUIET = new Set([
  'sync/offline',
  'sync/changed',
  'auth/required',
  'protected/storage-disabled',
]);
const BLOCKED = new Set([
  'auth/revoked',
  'auth/denied',
  'protected/forbidden',
  'sync/resnapshot',
]);

const sleepOf = (failures) =>
  Math.min(MAX_DELAY, MIN_DELAY * 2 ** Math.min(failures, 16));

const seqOf = (relays, prefix) => {
  const target = relays.find((item) => item.startsWith(prefix));
  return target === undefined ? 0 : Number(target.slice(prefix.length));
};

const createPersonalSync = (options) => {
  const { store, keys, queue, transport, now = Date.now } = options;
  const { membership = null, state = null, extra = null } = options;
  const { isAcking = true } = options;
  const { report = () => {}, notify = () => {} } = options;
  const { timers = BROWSER_TIMERS } = options;
  const scope = store.scope;
  let isRunning = false;
  let isStopped = true;
  let subscription = null;
  let generation = 0;
  let isAgain = false;
  let running = null;
  let timer = null;
  let off = null;
  let offMembers = null;
  let failures = 0;
  const control = { kick: () => Promise.resolve() };
  let envelopeCursor = 0;
  let isLoaded = state === null;
  const cursors = new Map();
  const tries = new Map();
  let status = { state: 'idle', code: '', at: 0 };
  let told = { state: 'idle', code: '' };

  const publish = (next) => {
    status = { ...next, at: now() };
    const isQuiet = next.state === 'syncing';
    const isSame = next.state === told.state && next.code === told.code;
    if (isQuiet || isSame) return;
    told = { state: next.state, code: next.code };
    notify(status);
  };

  const unavailable = (code) => {
    const error = new Error(code);
    error.code = code;
    return error;
  };

  const retryIn = (delay) => {
    if (isStopped) return;
    if (timer !== null) timers.clear(timer);
    timer = timers.set(() => {
      timer = null;
      control.kick();
    }, delay);
  };

  const current = (lease) => {
    const endpoint = transport.endpoint?.() ?? '';
    if (isStopped || lease !== subscription || lease.endpoint !== endpoint) {
      throw unavailable('sync/changed');
    }
  };

  const ensureSubscribed = async () => {
    const endpoint = transport.endpoint?.() ?? '';
    if (subscription?.endpoint === endpoint) return subscription;
    const rev = generation;
    const { source } = await transport.subscribe({ scope });
    if (typeof source !== 'string' || !/^[a-z0-9-]{1,128}$/i.test(source)) {
      throw unavailable('sync/changed');
    }
    await transport.watch?.();
    const hash = await sha256Hex(utf8(JSON.stringify([endpoint, source])));
    if (
      rev !== generation ||
      isStopped ||
      (transport.endpoint?.() ?? '') !== endpoint
    ) {
      throw unavailable('sync/changed');
    }
    const relay = SERVER + hash + '#';
    subscription = { endpoint, source: 'server:' + hash, relay };
    envelopeCursor = cursors.get(subscription.source) ?? 0;
    tries.clear();
    return subscription;
  };

  const exchangeMembership = async () => {
    const hasApi = transport.history && transport.announce;
    if (membership === null || !hasApi) return;
    await membership.exchange(transport);
  };

  const pushEnvelopes = async (lease) => {
    current(lease);
    const items = queue.list(BATCH);
    if (items.length === 0) return;
    const texts = items.map((item) => item.text);
    const reply = await transport.push({ scope, envelopes: texts });
    current(lease);
    const done = [];
    reply.envelopes.forEach((result, index) => {
      const { id } = items[index];
      const isRejected = result.status === 'rejected';
      const isLagging = isRejected && result.code === LAGGING;
      const count = (tries.get(id) ?? 0) + (isLagging ? 1 : 0);
      tries.set(id, count);
      const isKept = isRejected && RETRYABLE.has(result.code);
      if (isKept || (isLagging && count < ENVELOPE_TRIES)) return;
      tries.delete(id);
      done.push(id);
    });
    await queue.done(done);
  };

  const pushOperations = async (lease) => {
    current(lease);
    const due = store.outbox.due(BATCH, lease.relay);
    if (due.length === 0) return;
    for (const entry of due) store.outbox.attempt(entry.opId);
    const texts = due.map((entry) => entry.text);
    const reply = await transport.push({ scope, ops: texts });
    current(lease);
    reply.ops.forEach((result, index) => {
      const { opId } = due[index];
      if (result.status === 'stored' || result.status === 'duplicate') {
        store.outbox.relayed(opId, `${lease.relay}${result.seq}`);
        return;
      }
      if (RETRYABLE.has(result.code)) return;
      store.outbox.quarantined(opId, lease.relay, result.code ?? 'rejected');
    });
  };

  const loadCursors = async () => {
    if (isLoaded) return;
    const stored = await state.read('sync');
    const positions = stored?.positions;
    if (Array.isArray(positions) && positions.length <= CACHE_SIZE) {
      for (const [key, value] of positions) {
        if (
          /^server:[a-f0-9]{64}$/.test(key) &&
          Number.isSafeInteger(value) &&
          value >= 0
        ) {
          cursors.set(key, value);
        }
      }
    }
    isLoaded = true;
  };

  const saveCursor = async (source, before) => {
    if (state === null || envelopeCursor === before) return;
    cursors.delete(source);
    cursors.set(source, envelopeCursor);
    if (cursors.size > CACHE_SIZE) cursors.delete(cursors.keys().next().value);
    await state.write('sync', { positions: [...cursors] });
  };

  const settleEnvelopes = async (reply) => {
    const items = reply.envelopes;
    let fresh = false;
    let isSettled = true;
    if (items.length > 0) {
      const results = await keys.accept(items);
      for (const result of results) {
        if (result.status === 'deferred') {
          isSettled = false;
          break;
        }
        envelopeCursor = result.seq;
        fresh = fresh || result.status === 'accepted';
      }
    }
    const isComplete = items.length < BATCH && isSettled;
    if (isComplete && reply.envelopeHead > envelopeCursor) {
      envelopeCursor = reply.envelopeHead;
    }
    return fresh;
  };

  const settleAcks = (acks, lease) => {
    if (acks.length === 0) return;
    for (const view of store.outbox.list()) {
      const seq = seqOf(view.relays, lease.relay);
      if (seq === 0) continue;
      for (const { deviceId, position } of acks) {
        if (position >= seq) store.outbox.applied(view.opId, deviceId);
      }
    }
    if (store.outbox.list().length > PRUNE_AT) store.outbox.prune();
  };

  const pullOnce = async (lease) => {
    current(lease);
    const { source } = lease;
    const after = store.cursor(source);
    const before = envelopeCursor;
    const reply = await transport.pull({
      scope,
      after,
      limit: BATCH,
      envelopesAfter: envelopeCursor,
      ack: after,
    });
    current(lease);
    const isFresh = await settleEnvelopes(reply);
    current(lease);
    await saveCursor(source, before);
    if (isFresh) await store.retry('key');
    const isBehind = reply.head < after;
    if (isBehind) throw unavailable('sync/server-behind');
    if ((reply.horizon ?? 0) > after) throw unavailable('sync/resnapshot');
    const isKeyed = keys.state().keys > 0;
    if (reply.records.length > 0 && isKeyed) {
      const items = reply.records.map(({ seq, text }) => ({
        text,
        position: seq - 1,
      }));
      current(lease);
      await store.receive(items, source);
    }
    current(lease);
    if (isAcking) settleAcks(reply.acks, lease);
    const isProgress = store.cursor(source) > after || envelopeCursor > before;
    const hasMore = reply.head > store.cursor(source) && isKeyed;
    const hasEnvelopes = reply.envelopeHead > envelopeCursor;
    return isProgress && (hasMore || hasEnvelopes);
  };

  const pullAll = async (lease) => {
    for (let page = 0; page < PAGES; page++) {
      const more = await pullOnce(lease);
      if (!more) return;
    }
    isAgain = true;
  };

  const cycle = async () => {
    if (!transport.available()) throw unavailable('sync/offline');
    await loadCursors();
    const lease = await ensureSubscribed();
    await exchangeMembership();
    if (extra !== null) await extra();
    await keys.refresh();
    await pushEnvelopes(lease);
    await pushOperations(lease);
    await pullAll(lease);
    await store.retry('head');
  };

  const succeed = () => {
    failures = 0;
    publish({ state: 'idle', code: '' });
    const delay = store.outbox.nextDue(subscription?.relay);
    if (delay !== null) retryIn(Math.max(delay, MIN_DELAY));
  };

  const fail = (error) => {
    const code = error?.code ?? error?.message ?? 'sync/error';
    const isQuiet = QUIET.has(code);
    const isBlocked = BLOCKED.has(code);
    if (!isQuiet && !isBlocked) report(error);
    subscription = null;
    generation++;
    failures++;
    let next = 'failed';
    if (isQuiet) next = 'offline';
    if (isBlocked) next = 'blocked';
    if (code === 'protected/storage-disabled') next = 'peer-only';
    publish({ state: next, code });
    if (next === 'peer-only') return;
    retryIn(isBlocked ? MAX_DELAY : sleepOf(failures - 1));
  };

  const attempt = async () => {
    publish({ state: 'syncing', code: '' });
    try {
      await cycle();
      succeed();
    } catch (error) {
      fail(error);
    }
  };

  const loop = async () => {
    for (;;) {
      isAgain = false;
      await attempt();
      if (!isAgain || isStopped) return;
    }
  };

  const kick = () => {
    if (isStopped) return Promise.resolve();
    if (isRunning) {
      isAgain = true;
      return running;
    }
    isRunning = true;
    running = loop().finally(() => {
      isRunning = false;
      running = null;
    });
    return running;
  };

  control.kick = kick;

  const start = () => {
    if (!isStopped) return kick();
    isStopped = false;
    off = transport.onHead((data) => {
      if (data?.scope === scope) control.kick();
    });
    offMembers = transport.onMembership?.(() => void control.kick()) ?? null;
    return kick();
  };

  const stop = async () => {
    isStopped = true;
    subscription = null;
    generation++;
    if (timer !== null) timers.clear(timer);
    timer = null;
    if (off !== null) off();
    off = null;
    if (offMembers !== null) offMembers();
    offMembers = null;
    await running;
  };

  const reconnected = () => {
    subscription = null;
    generation++;
    failures = 0;
    return kick();
  };

  return {
    start,
    stop,
    kick,
    reconnected,
    state: () => ({
      ...status,
      failures,
      envelopeCursor,
      source: subscription?.source,
    }),
  };
};

export { SERVER, createPersonalSync };
