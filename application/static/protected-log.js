import { fail, isHex } from './canonical.js';
import { isDeviceId, isRandomId } from './ids.js';
import {
  digestOf,
  openOperation,
  readOperation,
} from './protected-operation.js';

const VERSION = 1;
const STATUSES = ['pending', 'applied', 'rejected', 'quarantined'];
const WAITS = ['deps', 'key', 'head'];
const DEFAULTS = {
  maxPending: 1024,
  maxPendingBytes: 8 * 1024 * 1024,
  maxQuarantined: 1024,
  maxEntries: 262144,
  maxAhead: 4096,
  maxEvidence: 64,
};
const WAIT_OF = new Map([
  ['op/unknown-head', 'head'],
  ['op/unknown-sender', 'head'],
  ['op/no-key', 'key'],
]);

const summaryOf = (entry) => ({
  key: entry.key,
  status: entry.status,
  code: entry.code,
  wait: entry.wait,
});

const createLog = (options = {}) => {
  const limits = { ...DEFAULTS, ...options.limits };
  const entries = new Map();
  const applied = new Set();
  const counters = new Map();
  const pending = new Map();
  const cursors = new Map();
  const evidence = [];
  let pendingBytes = 0;

  const note = (item) => {
    if (evidence.length >= limits.maxEvidence) evidence.shift();
    evidence.push(item);
  };

  const hold = (entry) => {
    pendingBytes += entry.text === null ? 0 : entry.text.length;
  };

  const release = (entry) => {
    pendingBytes -= entry.text === null ? 0 : entry.text.length;
    entry.text = null;
  };

  const countOf = (status) => {
    let count = 0;
    for (const entry of entries.values()) {
      if (entry.status === status) count++;
    }
    return count;
  };

  const evict = (keep) => {
    const evicted = [];
    for (const entry of [...pending.values()]) {
      const isOver =
        pending.size > limits.maxPending ||
        pendingBytes > limits.maxPendingBytes;
      if (!isOver) break;
      if (entry.key === keep && pending.size === 1) continue;
      release(entry);
      pending.delete(entry.key);
      entry.status = 'quarantined';
      entry.code = 'log/overflow';
      entry.wait = null;
      entry.ready = false;
      evicted.push(entry.key);
    }
    return evicted;
  };

  const drop = (key) => {
    const entry = entries.get(key);
    if (entry === undefined || !key.startsWith('pre/')) fail('log/drop');
    release(entry);
    pending.delete(key);
    entries.delete(key);
  };

  const offer = (header, digest) => {
    const key = `${header.deviceId}/${header.opId}`;
    const early = entries.get(`pre/${digest}`);
    if (early !== undefined) {
      const { status, code } = early;
      return { kind: 'duplicate', key: early.key, status, code };
    }
    const known = entries.get(key);
    if (known === undefined) {
      const ctrKey = `${header.deviceId}/${header.ctr}`;
      const other = counters.get(ctrKey);
      if (other !== undefined && other !== key) {
        note({
          kind: 'ctr-reuse',
          deviceId: header.deviceId,
          ctr: header.ctr,
          keys: [other, key],
        });
      }
      return { kind: 'new', key };
    }
    if (known.digest !== digest) {
      note({ kind: 'conflict', key, digests: [known.digest, digest] });
      return { kind: 'conflict', key };
    }
    const isOverflow = known.code === 'log/overflow';
    const kind =
      known.status === 'pending' || isOverflow ? 'retry' : 'duplicate';
    return { kind, key, status: known.status, code: known.code };
  };

  const missing = (header) => header.deps.filter((id) => !applied.has(id));

  const wakeDeps = () => {
    for (const entry of pending.values()) {
      const isDeps = entry.wait === 'deps';
      if (isDeps && entry.deps.every((id) => applied.has(id))) {
        entry.ready = true;
      }
    }
  };

  const checkOutcome = (header, outcome, text) => {
    if (!STATUSES.includes(outcome.status)) fail('log/status');
    if (outcome.status === 'pending') {
      if (!WAITS.includes(outcome.wait)) fail('log/wait');
      if (typeof text !== 'string') fail('log/text');
    }
    if (outcome.status === 'applied' && missing(header).length > 0) {
      fail('log/deps');
    }
  };

  const settle = (header, digest, outcome, text = null) => {
    checkOutcome(header, outcome, text);
    const key = outcome.unverified
      ? `pre/${digest}`
      : `${header.deviceId}/${header.opId}`;
    let entry = entries.get(key);
    if (entry === undefined) {
      if (entries.size >= limits.maxEntries) fail('log/full');
      entry = {
        key,
        opId: header.opId,
        deviceId: header.deviceId,
        digest,
        deps: header.deps.slice(),
        ctr: header.ctr,
        text: null,
        ready: false,
      };
      entries.set(key, entry);
      if (!outcome.unverified) {
        counters.set(`${header.deviceId}/${header.ctr}`, key);
      }
    } else if (entry.digest !== digest) {
      fail('log/conflict');
    }
    release(entry);
    pending.delete(key);
    entry.status = outcome.status;
    entry.code = outcome.code ?? null;
    entry.wait = outcome.wait ?? null;
    entry.ready = false;
    const keepsText =
      outcome.status === 'pending' ||
      (outcome.status === 'quarantined' && typeof text === 'string');
    if (keepsText) {
      entry.text = text;
      hold(entry);
    }
    if (outcome.status === 'pending') pending.set(key, entry);
    if (outcome.status === 'applied') {
      applied.add(entry.opId);
      wakeDeps();
    }
    const evicted = evict(key);
    return { ...summaryOf(entry), evicted };
  };

  const ready = () => {
    const found = [];
    for (const entry of pending.values()) {
      if (!entry.ready) continue;
      entry.ready = false;
      found.push({ key: entry.key, text: entry.text });
    }
    return found;
  };

  const wake = (wait) => {
    let count = 0;
    for (const entry of pending.values()) {
      if (entry.wait !== wait) continue;
      entry.ready = true;
      count++;
    }
    return count;
  };

  const cursorOf = (source) => {
    if (!cursors.has(source)) {
      cursors.set(source, { done: 0, ahead: new Set() });
    }
    return cursors.get(source);
  };

  const mark = (source, position) => {
    if (!Number.isSafeInteger(position) || position < 0) fail('log/position');
    const cursor = cursorOf(source);
    if (position < cursor.done) return cursor.done;
    if (cursor.ahead.size >= limits.maxAhead && position !== cursor.done) {
      fail('log/ahead');
    }
    cursor.ahead.add(position);
    while (cursor.ahead.has(cursor.done)) {
      cursor.ahead.delete(cursor.done);
      cursor.done++;
    }
    return cursor.done;
  };

  const cursor = (source) => cursors.get(source)?.done ?? 0;

  const advance = (source, position) => {
    if (!Number.isSafeInteger(position) || position < 0) fail('log/position');
    const state = cursorOf(source);
    if (position <= state.done) return state.done;
    state.done = position;
    for (const at of [...state.ahead]) {
      if (at < position) state.ahead.delete(at);
    }
    while (state.ahead.has(state.done)) {
      state.ahead.delete(state.done);
      state.done++;
    }
    return state.done;
  };

  const adopt = (items) => {
    let added = 0;
    for (const item of items) {
      const { deviceId, opId, digest } = item;
      const key = `${deviceId}/${opId}`;
      const known = entries.get(key);
      if (known !== undefined) {
        if (known.digest !== digest) note({ kind: 'conflict', key });
        continue;
      }
      if (entries.size >= limits.maxEntries) fail('log/full');
      entries.set(key, {
        key,
        opId,
        deviceId,
        digest,
        deps: [],
        ctr: null,
        text: null,
        ready: false,
        status: 'applied',
        code: null,
        wait: null,
      });
      applied.add(opId);
      added++;
    }
    wakeDeps();
    return added;
  };

  const exportLog = () => ({
    v: VERSION,
    entries: [...entries.values()].map((e) => ({
      key: e.key,
      opId: e.opId,
      deviceId: e.deviceId,
      digest: e.digest,
      status: e.status,
      code: e.code,
      wait: e.wait,
      deps: e.deps,
      ctr: e.ctr,
      text: e.text,
      ready: e.ready,
    })),
    cursors: [...cursors].map(([source, c]) => ({
      source,
      done: c.done,
      ahead: [...c.ahead].sort((a, b) => a - b),
    })),
    evidence: evidence.slice(),
  });

  const restore = (snapshot) => {
    if (snapshot.v !== VERSION) fail('log/version');
    for (const item of snapshot.entries) {
      const isShape =
        isDeviceId(item.deviceId) &&
        isRandomId(item.opId) &&
        (item.key === `${item.deviceId}/${item.opId}` ||
          item.key === `pre/${item.digest}`) &&
        isHex(item.digest, 32) &&
        STATUSES.includes(item.status);
      if (!isShape) fail('log/snapshot');
      const entry = { ...item, deps: item.deps.slice() };
      entries.set(entry.key, entry);
      const isKnown = !entry.key.startsWith('pre/');
      if (entry.ctr !== null && isKnown) {
        counters.set(`${entry.deviceId}/${entry.ctr}`, entry.key);
      }
      if (entry.status === 'applied') applied.add(entry.opId);
      hold(entry);
      if (entry.status === 'pending') pending.set(entry.key, entry);
    }
    for (const item of snapshot.cursors) {
      cursors.set(item.source, { done: item.done, ahead: new Set(item.ahead) });
    }
    for (const item of snapshot.evidence) note(item);
  };

  if (options.snapshot !== undefined) restore(options.snapshot);

  return {
    offer,
    drop,
    missing,
    settle,
    ready,
    wake,
    mark,
    advance,
    adopt,
    cursor,
    export: exportLog,
    get: (key) => {
      const entry = entries.get(key);
      return entry === undefined ? null : summaryOf(entry);
    },
    has: (opId) => applied.has(opId),
    find: (opIds) => {
      const found = new Map();
      for (const entry of entries.values()) {
        const isWanted = entry.status === 'applied' && opIds.has(entry.opId);
        if (!isWanted) continue;
        found.set(entry.opId, { deviceId: entry.deviceId, ctr: entry.ctr });
      }
      return found;
    },
    evidence: () => evidence.slice(),
    stats: () => ({
      entries: entries.size,
      applied: applied.size,
      pending: pending.size,
      rejected: countOf('rejected'),
      quarantined: countOf('quarantined'),
      pendingBytes,
    }),
  };
};

const outcomeOf = (opened) => {
  const { code, disposition } = opened;
  if (disposition === 'defer') {
    return { status: 'pending', code, wait: WAIT_OF.get(code) ?? 'head' };
  }
  const status = disposition === 'quarantine' ? 'quarantined' : 'rejected';
  return { status, code };
};

const handle = async (options, text, applied, from = null) => {
  const { log, context, apply } = options;
  if (from !== null && from.startsWith('pre/')) log.drop(from);
  let parsed = null;
  try {
    parsed = readOperation(text);
  } catch (error) {
    if (error.refusal === undefined) throw error;
    return { key: null, status: 'rejected', code: error.refusal.code };
  }
  const { header } = parsed;
  const digest = await digestOf(text);
  const seen = log.offer(header, digest);
  if (seen.kind === 'conflict') {
    return { key: seen.key, status: 'rejected', code: 'log/conflict' };
  }
  if (seen.kind === 'duplicate') {
    return {
      key: seen.key,
      status: seen.status,
      code: seen.code,
      duplicate: true,
    };
  }
  const { validate = () => true } = context;
  let waiting = false;
  const opened = await openOperation({
    ...context,
    text,
    validate: (input) => {
      waiting = log.missing(input.header).length > 0;
      return waiting || validate(input);
    },
  });
  if (!opened.ok) {
    const outcome = outcomeOf(opened);
    if (!opened.authentic) {
      if (outcome.status === 'rejected') {
        return { key: null, status: 'rejected', code: opened.code };
      }
      outcome.unverified = true;
    }
    return log.settle(header, digest, outcome, text);
  }
  if (waiting || log.missing(header).length > 0) {
    const outcome = { status: 'pending', code: 'log/deps', wait: 'deps' };
    return log.settle(header, digest, outcome, text);
  }
  await apply(opened, text);
  applied.push(header.opId);
  return log.settle(header, digest, { status: 'applied' });
};

const settleReady = async (options, applied) => {
  const results = [];
  let next = options.log.ready();
  while (next.length > 0) {
    for (const item of next) {
      results.push(await handle(options, item.text, applied, item.key));
    }
    next = options.log.ready();
  }
  return results;
};

const ingest = async (options) => {
  const { log, text, source, position } = options;
  const applied = [];
  const result = await handle(options, text, applied);
  const more = await settleReady(options, applied);
  const results = [result, ...more];
  if (source !== undefined) log.mark(source, position);
  return { result, results, applied };
};

const drain = async (options) => {
  const applied = [];
  const results = await settleReady(options, applied);
  return { results, applied };
};

export { DEFAULTS, createLog, ingest, drain };
