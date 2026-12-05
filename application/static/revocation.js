import { fail } from './canonical.js';
import {
  digestOf,
  openOperation,
  readOperation,
} from './protected-operation.js';

const KINDS = ['valid', 'historical', 'quarantine', 'reject', 'defer'];

const KIND_OF = new Map([
  ['quarantine', 'quarantine'],
  ['defer', 'defer'],
  ['reject', 'reject'],
]);

const UNREADABLE = new Set(['op/decrypt', 'op/invalid', 'op/key-mismatch']);

const keyOf = (entry) => `${entry.deviceId}/${entry.opId}`;

const refusedBeforeParse = (error) => ({
  kind: 'reject',
  code: error.refusal.code,
  reason: error.refusal.reason ?? null,
  key: null,
  recoverable: false,
  authentic: false,
});

const classifyOperation = async (options) => {
  const { text } = options;
  let parsed = null;
  try {
    parsed = readOperation(text);
  } catch (error) {
    if (error.refusal === undefined) throw error;
    return refusedBeforeParse(error);
  }
  const { header, key } = parsed;
  const digest = await digestOf(text);
  const base = { key, digest, header, deviceId: header.deviceId };
  const opened = await openOperation(options);
  if (opened.ok) {
    const isLate = opened.sender.revokedAfter;
    const kind = isLate ? 'historical' : 'valid';
    const done = { code: null, reason: null, recoverable: false };
    return { ...base, ...done, kind, opened, authentic: true };
  }
  const { code, reason, authentic, disposition } = opened;
  const kind = KIND_OF.get(disposition);
  const result = { ...base, kind, code, reason, authentic };
  if (kind !== 'quarantine' || options.probe === false) {
    return { ...result, recoverable: kind === 'quarantine' && authentic };
  }
  const probe = await openOperation({ ...options, certified: () => true });
  const isBroken = !probe.ok && UNREADABLE.has(probe.code);
  if (!isBroken) return { ...result, recoverable: authentic === true };
  const { code: broken, reason: why } = probe;
  return {
    ...result,
    kind: 'reject',
    code: broken,
    reason: why,
    recoverable: false,
  };
};

const compareKeys = (a, b) => {
  if (a.key === b.key) return 0;
  return a.key < b.key ? -1 : 1;
};

const orderEntries = (entries) => {
  const items = entries.toSorted(compareKeys);
  const byOp = new Map(items.map((item) => [item.opId, item]));
  const done = new Set();
  const order = [];
  const visit = (item, path) => {
    if (done.has(item.key) || path.has(item.key)) return;
    path.add(item.key);
    for (const dep of item.deps.toSorted()) {
      const parent = byOp.get(dep);
      if (parent !== undefined) visit(parent, path);
    }
    path.delete(item.key);
    done.add(item.key);
    order.push(item.key);
  };
  for (const item of items) visit(item, new Set());
  return order;
};

const dependentsOf = (entries, seeds) => {
  const lost = new Set(seeds.map((key) => key.split('/')[1]));
  const blocked = new Set();
  let grew = true;
  while (grew) {
    grew = false;
    for (const entry of entries) {
      const isBlocked = blocked.has(entry.key) || seeds.includes(entry.key);
      if (isBlocked) continue;
      if (!entry.deps.some((dep) => lost.has(dep))) continue;
      blocked.add(entry.key);
      lost.add(entry.opId);
      grew = true;
    }
  }
  return [...blocked].sort();
};

const reviewLog = async (options) => {
  const { snapshot, state, scope, userId, certified } = options;
  const { memberships = null, texts } = options;
  const applied = snapshot.entries.filter((e) => e.status === 'applied');
  const uncertain = [];
  for (const entry of applied) {
    const { deviceId, opId } = entry;
    let header = { scope, userId, deviceId, opId };
    let current = state;
    if (memberships !== null) {
      const text = texts?.get(entry.key);
      if (text === undefined) fail('personal/rebuild');
      header = readOperation(text).header;
      current = memberships.get(header.userId);
      if (current === undefined) fail('personal/rebuild');
    }
    if (current.devices.has(deviceId)) continue;
    const verdict =
      certified === undefined ? false : await certified(header, entry.digest);
    if (verdict !== true) uncertain.push(entry.key);
  }
  uncertain.sort();
  const blocked = dependentsOf(applied, uncertain);
  const isLost = new Set([...uncertain, ...blocked]);
  const certain = applied.map((e) => e.key).filter((key) => !isLost.has(key));
  return { uncertain, blocked, certain: certain.sort() };
};

const moveEntry = (entry, verdict, texts) => {
  const text = texts.get(entry.key) ?? null;
  const isBlocked = verdict.blocked.includes(entry.key);
  const code = isBlocked ? 'log/blocked' : 'op/revoked';
  const isPending = isBlocked && text !== null;
  if (isPending) {
    return {
      ...entry,
      status: 'pending',
      code: 'log/deps',
      wait: 'deps',
      text,
    };
  }
  return {
    ...entry,
    status: 'quarantined',
    code,
    wait: null,
    text,
    ready: false,
  };
};

const reclassifyLog = (snapshot, verdict, texts = new Map()) => {
  const moved = [];
  const lost = new Set([...verdict.uncertain, ...verdict.blocked]);
  const entries = snapshot.entries.map((entry) => {
    if (!lost.has(entry.key) || entry.status !== 'applied') return entry;
    const next = moveEntry(entry, verdict, texts);
    moved.push({ key: entry.key, status: next.status, code: next.code });
    return next;
  });
  return { snapshot: { ...snapshot, entries }, moved };
};

const releaseLog = async (options) => {
  const {
    snapshot,
    scope,
    userId,
    certified,
    texts = new Map(),
    direct = false,
  } = options;
  const released = [];
  const entries = [];
  for (const entry of snapshot.entries) {
    const text = entry.text ?? texts.get(entry.key) ?? null;
    const isHeld =
      entry.status === 'quarantined' && entry.code === 'op/revoked';
    if (!isHeld || text === null || certified === undefined) {
      entries.push(entry);
      continue;
    }
    const { deviceId, opId, digest } = entry;
    const header = direct
      ? readOperation(text).header
      : { scope, userId, deviceId, opId };
    const verdict = await certified(header, digest);
    if (verdict !== true) {
      entries.push(entry);
      continue;
    }
    released.push(entry.key);
    entries.push({
      ...entry,
      status: 'pending',
      wait: 'head',
      ready: true,
      text,
    });
  }
  return { snapshot: { ...snapshot, entries }, released };
};

const planRebuild = (snapshot, verdict) => {
  const certain = new Set(verdict.certain);
  const kept = snapshot.entries.filter((e) => certain.has(e.key));
  const order = orderEntries(kept);
  const dropped = [...verdict.uncertain, ...verdict.blocked].sort();
  const digests = new Map(kept.map((entry) => [entry.key, entry.digest]));
  return { order, dropped, digests, needed: dropped.length > 0 };
};

const rebuild = async (options) => {
  const { plan, source, context, apply } = options;
  const result = { applied: [], missing: [], mismatched: [], failed: [] };
  for (const key of plan.order) {
    const text = await source(key);
    if (typeof text !== 'string') {
      result.missing.push(key);
      continue;
    }
    const digest = await digestOf(text);
    if (digest !== plan.digests.get(key)) {
      result.mismatched.push(key);
      continue;
    }
    const opened = await openOperation({ ...context, text });
    if (!opened.ok) {
      result.failed.push({ key, code: opened.code });
      continue;
    }
    await apply(opened, text);
    result.applied.push(opened.header.opId);
  }
  const { missing, mismatched, failed } = result;
  const isComplete = !missing.length && !mismatched.length && !failed.length;
  return { ...result, complete: isComplete };
};

const reconcile = async (options) => {
  const { snapshot, texts } = options;
  const verdict = await reviewLog(options);
  const plan = planRebuild(snapshot, verdict);
  const { snapshot: next, moved } = reclassifyLog(snapshot, verdict, texts);
  return { verdict, plan, snapshot: next, moved };
};

export {
  KINDS,
  keyOf,
  classifyOperation,
  orderEntries,
  dependentsOf,
  reviewLog,
  reclassifyLog,
  releaseLog,
  planRebuild,
  rebuild,
  reconcile,
};
