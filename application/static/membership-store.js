import { fail, canonicalText, parseCanonical } from './canonical.js';
import { applyEvent, readEvent, readStart, MAX_EVENTS } from './membership.js';

const GENESIS = 'genesis';
const LOG = 'log';
const META = 'meta';
const PENDING = 'pending';
const META_KEYS = ['v', 'head', 'gen', 'seq', 'count'];

const failWith = (code, extra) => {
  const error = new Error(code);
  error.code = code;
  Object.assign(error, extra);
  throw error;
};

const queueLock = () => {
  let tail = Promise.resolve();
  return (task) => {
    const result = tail.then(task);
    tail = result.catch(() => {});
    return result;
  };
};

const createMemoryBackend = () => {
  const data = new Map();
  return {
    data,
    read: async (key) => data.get(key) ?? null,
    append: async (key, text) => {
      data.set(key, (data.get(key) ?? '') + text);
    },
    swap: async (key, expected, value) => {
      const current = data.get(key) ?? null;
      if (current !== expected) return false;
      data.set(key, value);
      return true;
    },
  };
};

const pathOf = (node) => {
  const path = [];
  for (let at = node; at !== null; at = at.parent) path.push(at);
  return path;
};

const commonAncestor = (a, b) => {
  const known = new Set(pathOf(a));
  for (let at = b; at !== null; at = at.parent) {
    if (known.has(at)) return at;
  }
  return fail('store/corrupt');
};

const childToward = (ancestor, leaf) => {
  let at = leaf;
  while (at.parent !== ancestor) at = at.parent;
  return at;
};

const kindOf = (children) => {
  const actions = new Set(children.map((node) => node.record.action));
  if (actions.size !== 1) return 'fork';
  const [action] = actions;
  if (action === 'recover') return 'recovery';
  return action === 'transfer-admin' ? 'transfer' : 'fork';
};

const computeView = (nodes) => {
  const leaves = [...nodes.values()].filter((node) => node.children.size === 0);
  const gen = Math.max(...leaves.map((node) => node.state.gen));
  const tops = leaves.filter((node) => node.state.gen === gen);
  const orphans = leaves.filter((node) => node.state.gen < gen);
  const ids = orphans.map((node) => node.id).sort();
  if (tops.length === 1) {
    return { at: tops[0], gen, conflict: null, orphans: ids };
  }
  const at = tops.reduce(commonAncestor);
  const children = tops.map((leaf) => childToward(at, leaf));
  const events = children.map((node) => node.id).sort();
  const kind = kindOf(children);
  const tips = tops.map((node) => node.id).sort();
  const conflict = { kind, at: at.id, gen, events, tips };
  return { at, gen, conflict, orphans: ids };
};

const splitLog = (text) => {
  if (text === null || text === '') return [];
  const lines = text.split('\n');
  if (lines.pop() !== '') fail('store/torn-log');
  return lines;
};

const hasRotationAfter = (tip, based) => {
  const ancestor = commonAncestor(tip, based);
  for (let at = tip; at !== ancestor; at = at.parent) {
    if (at.record.action === 'rotate-recovery') return true;
  }
  return false;
};

const initStore = async (options) => {
  const { backend, genesis, expectedUserId } = options;
  const read = await readStart(genesis);
  const hasExpected = expectedUserId !== undefined;
  if (hasExpected && read.userId !== expectedUserId) {
    fail('store/user-mismatch');
  }
  const text = canonicalText(read.record);
  const isNew = await backend.swap(GENESIS, null, text);
  if (isNew) return;
  const stored = await backend.read(GENESIS);
  if (stored !== text) fail('store/genesis-conflict');
};

const openStore = async (options) => {
  const { backend, lock = queueLock() } = options;
  const nodes = new Map();
  let lines = [];
  let metaRaw = null;
  let pendingRaw = null;
  let view = null;
  let root = null;

  const addNode = (id, record, state, parent) => {
    const node = { id, record, state, parent, children: new Set() };
    nodes.set(id, node);
    if (parent !== null) parent.children.add(node);
    view = null;
    return node;
  };

  const current = () => {
    if (view === null) view = computeView(nodes);
    return view;
  };

  const loadGenesis = async () => {
    const text = await backend.read(GENESIS);
    if (text === null) fail('store/uninitialized');
    const read = await readStart(text);
    root = addNode(read.userId, null, read.state, null);
  };

  const loadLines = async () => {
    const text = await backend.read(LOG);
    const next = splitLog(text);
    const isPrefix = lines.every((line, i) => next[i] === line);
    if (!isPrefix || next.length < lines.length) fail('store/rollback');
    for (let i = lines.length; i < next.length; i++) {
      const read = await readEvent(next[i]);
      const parent = nodes.get(read.record.prev);
      if (parent === undefined || nodes.has(read.eventId)) {
        fail('store/corrupt');
      }
      const applied = await applyEvent(parent.state, read.record);
      addNode(read.eventId, read.record, applied.state, parent);
    }
    lines = next;
  };

  const checkMeta = () => {
    if (metaRaw === null) return;
    const meta = parseCanonical(metaRaw);
    if (Object.keys(meta).sort().join() !== META_KEYS.toSorted().join()) {
      fail('store/meta');
    }
    const known = nodes.has(meta.head);
    if (!known || meta.count > lines.length) fail('store/rollback');
    if (current().gen < meta.gen) fail('store/rollback');
    const { at } = current();
    if (at.state.gen === meta.gen && at.state.seq < meta.seq) {
      fail('store/rollback');
    }
  };

  const writeMeta = async () => {
    const { at, gen } = current();
    const count = lines.length;
    const meta = { v: 1, head: at.id, gen, seq: at.state.seq, count };
    const next = canonicalText(meta);
    if (next === metaRaw) return;
    const isSwapped = await backend.swap(META, metaRaw, next);
    if (!isSwapped) fail('store/cas');
    metaRaw = next;
  };

  const persist = async (read) => {
    if (lines.length >= MAX_EVENTS) fail('store/full');
    const parent = nodes.get(read.record.prev);
    const applied = await applyEvent(parent.state, read.record);
    const text = canonicalText(read.record);
    await backend.append(LOG, text + '\n');
    lines = lines.concat(text);
    addNode(read.eventId, read.record, applied.state, parent);
    await writeMeta();
    return text;
  };

  const readPending = () => {
    if (pendingRaw === null || pendingRaw === '') return null;
    return parseCanonical(pendingRaw);
  };

  const finishCommitted = async () => {
    const pending = readPending();
    const isCommitted = pending !== null && pending.phase === 'committed';
    if (!isCommitted || nodes.has(pending.eventId)) return;
    const read = await readEvent(pending.event);
    if (read.eventId !== pending.eventId) fail('store/pending-invalid');
    if (!nodes.has(read.record.prev)) fail('store/pending-invalid');
    await persist(read);
  };

  const refresh = async () => {
    if (root === null) await loadGenesis();
    await loadLines();
    metaRaw = await backend.read(META);
    pendingRaw = await backend.read(PENDING);
    checkMeta();
    await finishCommitted();
    await writeMeta();
  };

  const statusOf = () => {
    const { at, gen, conflict, orphans } = current();
    const pending = readPending();
    const relinquished = pending !== null && pending.phase === 'committed';
    const isFree = conflict === null && !relinquished;
    return {
      userId: root.id,
      state: at.state,
      head: at.id,
      gen,
      seq: at.state.seq,
      count: lines.length,
      conflict,
      orphans,
      pending,
      relinquished,
      mutable: isFree,
      distribution: conflict === null,
    };
  };

  const guardLocal = (parent) => {
    const { at, conflict } = current();
    if (conflict !== null) failWith('store/conflict', { conflict });
    const pending = readPending();
    const isCommitted = pending !== null && pending.phase === 'committed';
    if (isCommitted) fail('store/relinquished');
    if (parent !== at) fail('store/stale-head');
  };

  const guardRecover = (read, parent) => {
    if (read.record.action !== 'recover') return;
    const { at } = current();
    if (hasRotationAfter(at, parent)) fail('recover/stale');
  };

  const classify = (id) => {
    const { conflict, orphans } = current();
    if (orphans.includes(id)) return 'orphan';
    return conflict === null ? 'accepted' : 'conflict';
  };

  const acceptOne = async (input, local) => {
    const read = await readEvent(input);
    const { eventId } = read;
    if (nodes.has(eventId)) return { status: 'duplicate', eventId };
    const parent = nodes.get(read.record.prev);
    if (parent === undefined) {
      failWith('store/missing-predecessor', { missing: read.record.prev });
    }
    if (local) guardLocal(parent);
    guardRecover(read, parent);
    const text = await persist(read);
    const status = classify(eventId);
    return { status, eventId, text };
  };

  const submit = (input, options = {}) =>
    lock(async () => {
      await refresh();
      const result = await acceptOne(input, options.local === true);
      return { ...result, ...statusOf() };
    });

  const submitChain = (inputs) =>
    lock(async () => {
      await refresh();
      if (inputs.length > 64) fail('store/chain-limit');
      const results = [];
      for (const input of inputs) {
        results.push(await acceptOne(input, false));
      }
      return { results, ...statusOf() };
    });

  const status = () =>
    lock(async () => {
      await refresh();
      return statusOf();
    });

  const relationOf = (node) => {
    if (node === undefined) return 'unknown';
    const { at } = current();
    if (node === at) return 'current';
    return pathOf(at).includes(node) ? 'behind' : 'branch';
  };

  const assessHead = (headId) =>
    lock(async () => {
      await refresh();
      return relationOf(nodes.get(headId));
    });

  const inspect = (headId) =>
    lock(async () => {
      await refresh();
      const node = nodes.get(headId);
      const relation = relationOf(node);
      const known = node === undefined ? null : node.state;
      return { ...statusOf(), relation, known };
    });

  const historyTo = (id) =>
    lock(async () => {
      await refresh();
      const node = nodes.get(id);
      if (node === undefined) return fail('store/unknown-head');
      const path = pathOf(node).reverse().slice(1);
      return path.map((item) => canonicalText(item.record));
    });

  const swapPending = (expected, next) =>
    lock(async () => {
      await refresh();
      const before = readPending();
      const isSame = canonicalText(before) === canonicalText(expected);
      if (!isSame) fail('store/pending-changed');
      const raw = next === null ? '' : canonicalText(next);
      const isSwapped = await backend.swap(PENDING, pendingRaw, raw);
      if (!isSwapped) fail('store/cas');
      pendingRaw = raw;
      return statusOf();
    });

  const commitTransition = (input, expected, committed) =>
    lock(async () => {
      await refresh();
      const read = await readEvent(input);
      const parent = nodes.get(read.record.prev);
      if (parent === undefined) fail('store/stale-head');
      const before = readPending();
      const isSame = canonicalText(before) === canonicalText(expected);
      if (!isSame) fail('store/pending-changed');
      guardLocal(parent);
      await applyEvent(parent.state, read.record);
      const record = { ...committed, event: canonicalText(read.record) };
      record.eventId = read.eventId;
      const raw = canonicalText(record);
      const isSwapped = await backend.swap(PENDING, pendingRaw, raw);
      if (!isSwapped) fail('store/cas');
      pendingRaw = raw;
      await finishCommitted();
      return { eventId: read.eventId, text: record.event, ...statusOf() };
    });

  const checkpoints = () =>
    lock(async () => {
      await refresh();
      const found = [];
      for (const node of pathOf(current().at)) {
        if (node.record === null) continue;
        if (node.record.action !== 'checkpoint') continue;
        found.push({ eventId: node.id, record: node.record });
      }
      return found.reverse();
    });

  const resume = () =>
    lock(async () => {
      await refresh();
      return statusOf();
    });

  await lock(refresh);
  return {
    status,
    submit,
    submitChain,
    assessHead,
    inspect,
    historyTo,
    swapPending,
    commitTransition,
    checkpoints,
    resume,
  };
};

export { queueLock, createMemoryBackend, initStore, openStore };
