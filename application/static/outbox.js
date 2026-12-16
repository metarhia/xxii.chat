import { fail } from './canonical.js';
import { isRandomId } from './ids.js';
import { isScope } from './scopes.js';

const VERSION = 1;
const MAX_ENTRIES = 4096;
const MAX_TARGETS = 64;
const STAGES = ['committed', 'queued', 'relayed'];
const BACKOFF = { base: 1000, cap: 60000 };

const stateOf = (entry) => {
  if (entry.applied.size > 0) return 'applied';
  if (entry.quarantined.size > 0) return 'quarantined';
  return STAGES[entry.stage];
};

const sorted = (items) => {
  const list = [...items];
  return list.length > 1 ? list.sort() : list;
};

const viewOf = (entry) => ({
  opId: entry.opId,
  scope: entry.scope,
  state: stateOf(entry),
  attempts: entry.attempts,
  next: entry.next,
  relays: sorted(entry.relays),
  applied: sorted(entry.applied),
  quarantined: sorted(entry.quarantined),
});

const createOutbox = (options = {}) => {
  const { max = MAX_ENTRIES, now = Date.now, snapshot } = options;
  const { relayAfterApply = false } = options;
  const entries = new Map();

  const entryOf = (opId) => {
    const entry = entries.get(opId);
    if (entry === undefined) fail('outbox/unknown');
    return entry;
  };

  const room = (set, id) => {
    if (set.size >= MAX_TARGETS && !set.has(id)) fail('outbox/targets');
  };

  const enqueue = ({ opId, scope, text }) => {
    if (!isRandomId(opId) || !isScope(scope)) fail('outbox/shape');
    if (typeof text !== 'string') fail('outbox/shape');
    const known = entries.get(opId);
    if (known !== undefined) {
      if (known.text !== text) fail('outbox/conflict');
      return viewOf(known);
    }
    if (entries.size >= max) fail('outbox/full');
    const entry = {
      opId,
      scope,
      text,
      stage: 0,
      attempts: 0,
      next: now(),
      relays: new Set(),
      applied: new Set(),
      quarantined: new Map(),
    };
    entries.set(opId, entry);
    return viewOf(entry);
  };

  const delayOf = (attempts) =>
    Math.min(BACKOFF.cap, BACKOFF.base * 2 ** Math.min(attempts, 16));

  const attempt = (opId) => {
    const entry = entryOf(opId);
    entry.attempts++;
    entry.next = now() + delayOf(entry.attempts);
    if (entry.stage < 1) entry.stage = 1;
    return viewOf(entry);
  };

  const relayed = (opId, target) => {
    const entry = entryOf(opId);
    room(entry.relays, target);
    entry.relays.add(target);
    entry.stage = 2;
    return viewOf(entry);
  };

  const remoteApplied = (opId, deviceId) => {
    const entry = entryOf(opId);
    room(entry.applied, deviceId);
    entry.applied.add(deviceId);
    return viewOf(entry);
  };

  const remoteQuarantined = (opId, deviceId, code) => {
    const entry = entryOf(opId);
    if (entry.quarantined.size >= MAX_TARGETS) fail('outbox/targets');
    entry.quarantined.set(deviceId, code);
    return viewOf(entry);
  };

  const needsRelay = (entry, prefix) => {
    const target = prefix ?? 'server';
    if (entry.quarantined.has(target)) return false;
    if (entry.applied.size > 0 && !relayAfterApply) return false;
    if (prefix === undefined) return entry.stage < 2;
    for (const relay of entry.relays) {
      if (relay.startsWith(prefix)) return false;
    }
    return true;
  };

  const due = (limit = 64, prefix) => {
    const time = now();
    const found = [];
    for (const entry of entries.values()) {
      if (found.length === limit) break;
      if (entry.next <= time && needsRelay(entry, prefix)) found.push(entry);
    }
    return found.slice(0, limit).map((e) => ({ ...viewOf(e), text: e.text }));
  };

  const nextDue = (prefix) => {
    let soon = Infinity;
    for (const entry of entries.values()) {
      if (needsRelay(entry, prefix)) soon = Math.min(soon, entry.next);
    }
    return soon === Infinity ? null : Math.max(0, soon - now());
  };

  const prune = () => {
    let removed = 0;
    for (const [opId, entry] of entries) {
      if (stateOf(entry) !== 'applied' || needsRelay(entry)) continue;
      entries.delete(opId);
      removed++;
    }
    return removed;
  };

  const discard = (opId) => {
    const entry = entryOf(opId);
    if (stateOf(entry) !== 'quarantined') fail('outbox/state');
    entries.delete(opId);
  };

  const exportOutbox = () => ({
    v: VERSION,
    entries: [...entries.values()].map((e) => ({
      opId: e.opId,
      scope: e.scope,
      text: e.text,
      stage: e.stage,
      attempts: e.attempts,
      next: e.next,
      relays: sorted(e.relays),
      applied: sorted(e.applied),
      quarantined: [...e.quarantined],
    })),
  });

  const restore = (data) => {
    if (data.v !== VERSION || data.entries.length > max) {
      fail('outbox/snapshot');
    }
    for (const item of data.entries) {
      const isStage =
        Number.isInteger(item.stage) && item.stage >= 0 && item.stage <= 2;
      if (!isStage || !isRandomId(item.opId) || !isScope(item.scope)) {
        fail('outbox/snapshot');
      }
      entries.delete(item.opId);
      entries.set(item.opId, {
        ...item,
        relays: new Set(item.relays),
        applied: new Set(item.applied),
        quarantined: new Map(item.quarantined),
      });
    }
  };

  if (snapshot !== undefined) restore(snapshot);

  return {
    enqueue,
    attempt,
    relayed,
    remoteApplied,
    remoteQuarantined,
    due,
    nextDue,
    prune,
    discard,
    export: exportOutbox,
    get: (opId) => {
      const entry = entries.get(opId);
      return entry === undefined ? null : viewOf(entry);
    },
    size: () => entries.size,
    list: () => [...entries.values()].map(viewOf),
    counts: () => {
      const counts = {
        committed: 0,
        queued: 0,
        relayed: 0,
        applied: 0,
        quarantined: 0,
      };
      for (const entry of entries.values()) counts[stateOf(entry)]++;
      return counts;
    },
  };
};

export { VERSION, MAX_ENTRIES, createOutbox };
