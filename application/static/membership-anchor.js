import {
  fail,
  unb64u,
  hex,
  isHex,
  canonical,
  hasExactKeys,
} from './canonical.js';
import {
  deviceIdOf,
  isDeviceId,
  isEventId,
  isRandomId,
  isUserId,
} from './ids.js';
import { isPerms } from './permissions.js';
import {
  applyEvent,
  createCheckpoint,
  readEvent,
  readStart,
} from './membership.js';
import { anchorHash } from './checkpoint.js';

const VERSION = 1;
const SCOPE = 'membership';
const MAX_SNAPSHOT_BYTES = 48 * 1024;
const MAX_SUFFIX = 64;
const EVERY = 32;
const SOURCES = ['verified', 'pairing', 'pinned'];

const SNAPSHOT_KEYS = [
  'v',
  'userId',
  'gen',
  'seq',
  'head',
  'admin',
  'epoch',
  'recoverySerial',
  'recovery',
  'devices',
  'revoked',
  'usedAdmissions',
  'usedTransfers',
];

const sorted = (values) => [...values].sort();

const entryOf = (entry) => {
  const { deviceId, descriptor, perms, since } = entry;
  const item = { deviceId, descriptor, perms, since };
  if (entry.admission !== undefined) item.admission = entry.admission;
  if (entry.history !== undefined) item.history = entry.history;
  return item;
};

const snapshotOf = (state) => ({
  v: VERSION,
  userId: state.userId,
  gen: state.gen,
  seq: state.seq,
  head: state.head,
  admin: state.admin,
  epoch: state.epoch,
  recoverySerial: state.recoverySerial,
  recovery: state.recovery,
  devices: sorted(state.devices.keys()).map((id) =>
    entryOf(state.devices.get(id)),
  ),
  revoked: sorted(state.revoked),
  usedAdmissions: sorted(state.usedAdmissions),
  usedTransfers: sorted(state.usedTransfers),
});

const digestOfSnapshot = async (snapshot) => {
  const bytes = canonical(snapshot, MAX_SNAPSHOT_BYTES);
  return hex(await anchorHash(bytes));
};

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

const isUniqueSorted = (list, check) =>
  Array.isArray(list) &&
  list.every((item, i) => check(item) && (i === 0 || list[i - 1] < item));

const checkEntry = async (item) => {
  const isShape = item !== null && typeof item === 'object';
  const { deviceId, descriptor, perms, since } = isShape ? item : {};
  const isBase = isDeviceId(deviceId) && isPerms(perms) && isCount(since);
  const isDescriptor = descriptor?.deviceId === deviceId;
  if (!isBase || !isDescriptor) fail('anchor/device');
  const key = unb64u(descriptor.sign, 32);
  const id = await deviceIdOf(key);
  if (id !== deviceId) fail('anchor/device');
};

const restoreState = async (snapshot) => {
  if (!hasExactKeys(snapshot, SNAPSHOT_KEYS)) fail('anchor/shape');
  const isHead = isEventId(snapshot.head) || isUserId(snapshot.head);
  const isNumbers =
    isCount(snapshot.gen) &&
    isCount(snapshot.seq) &&
    isCount(snapshot.epoch) &&
    isCount(snapshot.recoverySerial);
  const isIds = isUserId(snapshot.userId) && isDeviceId(snapshot.admin);
  if (snapshot.v !== VERSION || !isHead || !isNumbers || !isIds) {
    fail('anchor/shape');
  }
  const { devices } = snapshot;
  if (!Array.isArray(devices) || devices.length > 32) fail('anchor/device');
  for (const item of devices) await checkEntry(item);
  const ids = devices.map((item) => item.deviceId);
  if (!isUniqueSorted(ids, isDeviceId)) fail('anchor/device');
  if (!ids.includes(snapshot.admin)) fail('anchor/admin');
  const isSets =
    isUniqueSorted(snapshot.revoked, isDeviceId) &&
    isUniqueSorted(snapshot.usedAdmissions, isRandomId) &&
    isUniqueSorted(snapshot.usedTransfers, isRandomId);
  if (!isSets) fail('anchor/shape');
  const state = {
    userId: snapshot.userId,
    gen: snapshot.gen,
    seq: snapshot.seq,
    head: snapshot.head,
    admin: snapshot.admin,
    devices: new Map(devices.map((item) => [item.deviceId, { ...item }])),
    revoked: new Set(snapshot.revoked),
    recovery: snapshot.recovery,
    epoch: snapshot.epoch,
    usedAdmissions: new Set(snapshot.usedAdmissions),
    usedTransfers: new Set(snapshot.usedTransfers),
    recoverySerial: snapshot.recoverySerial,
  };
  const again = await digestOfSnapshot(snapshotOf(state));
  const given = await digestOfSnapshot(snapshot);
  if (again !== given) fail('anchor/canonical');
  return state;
};

const createAnchorEvent = async (options) => {
  const { state, issuer, signPrivate, time } = options;
  const root = await digestOfSnapshot(snapshotOf(state));
  const payload = { scope: SCOPE, epoch: state.epoch, count: state.seq, root };
  return createCheckpoint({ state, issuer, signPrivate, time, ...payload });
};

const isAnchorEvent = (record) =>
  record.action === 'checkpoint' && record.payload.scope === SCOPE;

const dueAnchor = (state, lastSeq = 0, every = EVERY) =>
  state.seq - lastSeq >= every;

const createAnchorBook = (options = {}) => {
  const { maxUsers = 4096, perUser = 8 } = options;
  const users = new Map();

  const add = (userId, eventId, source, seq = 0) => {
    const isOk = isUserId(userId) && isEventId(eventId) && isCount(seq);
    if (!isOk || !SOURCES.includes(source)) fail('anchor/source');
    const items = users.get(userId) ?? new Map();
    users.delete(userId);
    items.set(eventId, { source, seq });
    while (items.size > perUser) {
      const oldest = [...items].sort((a, b) => a[1].seq - b[1].seq)[0][0];
      items.delete(oldest);
    }
    users.set(userId, items);
    while (users.size > maxUsers) users.delete(users.keys().next().value);
  };

  const learn = (applied) => {
    const { record, eventId } = applied;
    if (!isAnchorEvent(record)) return false;
    add(record.userId, eventId, 'verified', record.seq);
    return true;
  };

  const scan = async (genesis, events) => {
    const read = await readStart(genesis);
    let state = read.state;
    for (const input of events) {
      const applied = await applyEvent(state, input);
      state = applied.state;
      learn(applied);
    }
    return state;
  };

  const trusts = (userId, eventId) => users.get(userId)?.has(eventId) === true;

  const latest = (userId) => {
    const items = users.get(userId);
    if (items === undefined) return null;
    const [eventId, item] = [...items].sort((a, b) => b[1].seq - a[1].seq)[0];
    return { eventId, ...item };
  };

  const exportBook = () =>
    [...users].map(([userId, items]) => ({
      userId,
      items: [...items].map(([eventId, item]) => ({ eventId, ...item })),
    }));

  const restore = (list) => {
    for (const { userId, items } of list) {
      for (const item of items) {
        add(userId, item.eventId, item.source, item.seq);
      }
    }
  };

  if (options.snapshot !== undefined) restore(options.snapshot);

  return {
    add,
    learn,
    scan,
    trusts,
    latest,
    forget: (userId) => users.delete(userId),
    size: () => users.size,
    export: exportBook,
  };
};

const createView = (anchor, first) => {
  const states = new Map([[anchor.eventId, first]]);
  let tip = first;

  const statusOf = () => ({
    userId: tip.userId,
    state: tip,
    head: tip.head,
    gen: tip.gen,
    seq: tip.seq,
    count: states.size,
    conflict: null,
    orphans: [],
    pending: null,
    relinquished: false,
    mutable: true,
    distribution: true,
  });

  const extend = async (events) => {
    if (events.length > MAX_SUFFIX) fail('anchor/size');
    for (const input of events) {
      const applied = await applyEvent(tip, input);
      states.set(applied.eventId, applied.state);
      tip = applied.state;
    }
    return statusOf();
  };

  const inspect = async (headId) => {
    const known = states.get(headId) ?? null;
    let relation = 'unknown';
    if (known !== null) relation = headId === tip.head ? 'current' : 'behind';
    return { ...statusOf(), relation, known };
  };

  const historyTo = async () => fail('anchor/history');

  return {
    anchor,
    status: async () => statusOf(),
    inspect,
    historyTo,
    submitChain: extend,
    extend,
  };
};

const openAnchored = async (options) => {
  const { book, proof } = options;
  const { checkpoint, state: snapshot, events = [] } = proof;
  if (!Array.isArray(events) || events.length > MAX_SUFFIX) {
    fail('anchor/size');
  }
  const read = await readEvent(checkpoint);
  const { record, eventId } = read;
  if (!isAnchorEvent(record)) fail('anchor/checkpoint');
  if (!book.trusts(record.userId, eventId)) fail('anchor/untrusted');
  const digest = await digestOfSnapshot(snapshot);
  const { root, count } = record.payload;
  if (digest !== root || !isHex(root, 32)) fail('anchor/state');
  const before = await restoreState(snapshot);
  const isAt = before.userId === record.userId && before.seq === count;
  if (!isAt) fail('anchor/position');
  const applied = await applyEvent(before, record);
  const view = createView({ eventId, seq: record.seq }, applied.state);
  await view.extend(events);
  return view;
};

const proveAnchored = async (options) => {
  const { genesis, events, maxSuffix = MAX_SUFFIX } = options;
  const read = await readStart(genesis);
  let state = read.state;
  let mark = null;
  for (let i = 0; i < events.length; i++) {
    const { record } = await readEvent(events[i]);
    if (isAnchorEvent(record)) mark = { index: i, state };
    const applied = await applyEvent(state, events[i]);
    state = applied.state;
  }
  if (mark === null) return null;
  const suffix = events.slice(mark.index + 1);
  if (suffix.length > maxSuffix) return null;
  const checkpoint = events[mark.index];
  return { checkpoint, state: snapshotOf(mark.state), events: suffix };
};

export {
  VERSION,
  SCOPE,
  MAX_SNAPSHOT_BYTES,
  MAX_SUFFIX,
  EVERY,
  SOURCES,
  snapshotOf,
  restoreState,
  digestOfSnapshot,
  createAnchorEvent,
  isAnchorEvent,
  dueAnchor,
  createAnchorBook,
  openAnchored,
  proveAnchored,
};
