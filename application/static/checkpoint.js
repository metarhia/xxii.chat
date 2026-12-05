import {
  fail,
  canonical,
  concat,
  hex,
  isHex,
  unhex,
  utf8,
} from './canonical.js';
import { hash } from './suite.js';
import { isDeviceId, isRandomId } from './ids.js';
import {
  MAX_EVENTS,
  applyEvent,
  createCheckpoint,
  readStart,
} from './membership.js';
import { isScope } from './scopes.js';

const MAX_LEAVES = 65536;
const MAX_PATH = 17;
const MAX_PROOFS = 4096;
const MAX_PROOFS_PER_KEY = 4;
const MAX_EPOCH = 0xffffffff;

const LEAF = 0;
const NODE = 1;
const EMPTY = 2;
const ROOT = 3;
const RECOVERY_ID = 4;
const RECOVERY_SALT = 5;
const ANCHOR_STATE = 6;

const tagged = (tag, ...parts) =>
  hash('checkpoint', concat(Uint8Array.of(tag), ...parts));

const recoveryHash = (tag, text) => tagged(tag, utf8(text));

const anchorHash = (bytes) => tagged(ANCHOR_STATE, bytes);

const keyOf = (entry) => `${entry.deviceId}/${entry.opId}`;

const lineOf = (entry) => `${keyOf(entry)}/${entry.digest}`;

const isEntry = (entry) =>
  entry !== null &&
  typeof entry === 'object' &&
  isDeviceId(entry.deviceId) &&
  isRandomId(entry.opId) &&
  isHex(entry.digest, 32);

const leafHash = (entry) => tagged(LEAF, utf8(lineOf(entry)));

const splitAt = (count) => {
  let size = 1;
  while (size * 2 < count) size *= 2;
  return size;
};

const buildTree = async (hashes, from, to) => {
  const size = to - from;
  if (size === 1) return { hash: hashes[from], size };
  const half = splitAt(size);
  const left = await buildTree(hashes, from, from + half);
  const right = await buildTree(hashes, from + half, to);
  const joined = await tagged(NODE, left.hash, right.hash);
  return { hash: joined, size, left, right };
};

const pathOf = (tree, index) => {
  const path = [];
  let at = tree;
  let offset = index;
  while (at.size > 1) {
    const half = at.left.size;
    if (offset < half) {
      path.push(at.right.hash);
      at = at.left;
    } else {
      path.push(at.left.hash);
      offset -= half;
      at = at.right;
    }
  }
  return path.reverse();
};

const foldPath = async (leaf, index, count, path) => {
  if (count === 1) return path.length === 0 ? leaf : fail('checkpoint/path');
  if (path.length === 0) return fail('checkpoint/path');
  const half = splitAt(count);
  const rest = path.slice(0, -1);
  const sibling = path[path.length - 1];
  if (index < half) {
    const left = await foldPath(leaf, index, half, rest);
    return tagged(NODE, left, sibling);
  }
  const right = await foldPath(leaf, index - half, count - half, rest);
  return tagged(NODE, sibling, right);
};

const commitmentOf = async (scope, epoch, count, tree) => {
  const body = { scope, epoch, count, tree: hex(tree) };
  return hex(await tagged(ROOT, canonical(body, 512)));
};

const checkEpoch = (epoch) => {
  const isValid = Number.isSafeInteger(epoch) && epoch >= 0;
  if (!isValid || epoch > MAX_EPOCH) fail('checkpoint/epoch');
};

const normalize = (entries) => {
  if (!Array.isArray(entries) || entries.length > MAX_LEAVES) {
    fail('checkpoint/too-large');
  }
  const seen = new Map();
  for (const entry of entries) {
    if (!isEntry(entry)) fail('checkpoint/entry');
    const known = seen.get(keyOf(entry));
    if (known !== undefined && known.digest !== entry.digest) {
      fail('checkpoint/conflict');
    }
    const { deviceId, opId, digest } = entry;
    seen.set(keyOf(entry), { deviceId, opId, digest });
  }
  return [...seen.values()].sort((a, b) => (lineOf(a) < lineOf(b) ? -1 : 1));
};

const createSet = async (options) => {
  const { scope, epoch } = options;
  if (!isScope(scope)) fail('checkpoint/scope');
  checkEpoch(epoch);
  const entries = normalize(options.entries);
  const count = entries.length;
  const hashes = [];
  for (const entry of entries) hashes.push(await leafHash(entry));
  const tree = count === 0 ? null : await buildTree(hashes, 0, count);
  const top = tree === null ? await tagged(EMPTY) : tree.hash;
  const root = await commitmentOf(scope, epoch, count, top);
  const at = new Map(entries.map((entry, i) => [keyOf(entry), i]));
  const find = (deviceId, opId, digest) => {
    const index = at.get(`${deviceId}/${opId}`);
    if (index === undefined) return -1;
    return entries[index].digest === digest ? index : -1;
  };
  const prove = (deviceId, opId, digest) => {
    const index = find(deviceId, opId, digest);
    if (index < 0) return null;
    return { index, path: pathOf(tree, index).map(hex) };
  };
  return { scope, epoch, count, root, entries, find, prove };
};

const payloadOf = (set) => ({
  scope: set.scope,
  epoch: set.epoch,
  count: set.count,
  root: set.root,
});

const issueCheckpoint = async (options) => {
  const { state, issuer, signPrivate, scope, entries, time } = options;
  const set = await createSet({ scope, epoch: state.epoch, entries });
  const payload = payloadOf(set);
  const event = await createCheckpoint({
    state,
    issuer,
    signPrivate,
    time,
    ...payload,
  });
  return { set, event };
};

const splitEntries = (entries, size = MAX_LEAVES) => {
  const sorted = normalize(entries);
  const parts = [];
  for (let i = 0; i < sorted.length; i += size) {
    parts.push(sorted.slice(i, i + size));
  }
  return parts;
};

const isProof = (proof) => {
  if (proof === null || typeof proof !== 'object') return false;
  const { index, path } = proof;
  const isIndex = Number.isSafeInteger(index) && index >= 0;
  const isPath = Array.isArray(path) && path.length <= MAX_PATH;
  return isIndex && isPath && path.every((item) => isHex(item, 32));
};

const treeOf = async (checkpoint, entry, proof) => {
  const { count } = checkpoint;
  if (count < 1 || count > MAX_LEAVES || proof.index >= count) {
    return fail('checkpoint/proof');
  }
  const leaf = await leafHash(entry);
  const path = proof.path.map((item) => unhex(item, 32));
  return foldPath(leaf, proof.index, count, path);
};

const verifyInclusion = async (options) => {
  const { checkpoint, entry, proof } = options;
  if (!isEntry(entry) || !isProof(proof)) return false;
  try {
    const tree = await treeOf(checkpoint, entry, proof);
    const { scope, epoch, count } = checkpoint;
    const root = await commitmentOf(scope, epoch, count, tree);
    return root === checkpoint.root;
  } catch {
    return false;
  }
};

const readCheckpoint = (applied) => {
  const { record, eventId } = applied;
  if (record.action !== 'checkpoint') return null;
  const { scope, epoch, count, root } = record.payload;
  if (!isScope(scope) || count > MAX_LEAVES) return null;
  const { userId, seq, gen, issuer } = record;
  return { eventId, userId, seq, gen, issuer, scope, epoch, count, root };
};

const createIndex = () => {
  const items = new Map();

  const add = (applied) => {
    const item = readCheckpoint(applied);
    if (item === null) return null;
    if (items.size >= MAX_EVENTS) fail('checkpoint/index-full');
    items.set(item.eventId, item);
    return item;
  };

  const scan = async (genesis, events) => {
    const read = await readStart(genesis);
    let state = read.state;
    for (const input of events) {
      const applied = await applyEvent(state, input);
      state = applied.state;
      add(applied);
    }
    return state;
  };

  const retain = (isKept) => {
    for (const id of [...items.keys()]) {
      if (!isKept(id)) items.delete(id);
    }
  };

  return {
    add,
    scan,
    retain,
    get: (eventId) => items.get(eventId) ?? null,
    list: (scope) => [...items.values()].filter((i) => i.scope === scope),
    size: () => items.size,
  };
};

const createCertifier = (options) => {
  const { index } = options;
  const proofs = new Map();
  const sets = new Map();

  const addProof = (entry) => {
    const { deviceId, opId, checkpoint, index: at, path } = entry;
    if (!isHex(checkpoint, 32) || !isProof({ index: at, path })) return false;
    const key = `${deviceId}/${opId}`;
    const list = proofs.get(key) ?? [];
    if (!proofs.has(key) && proofs.size >= MAX_PROOFS) return false;
    if (list.length >= MAX_PROOFS_PER_KEY) return false;
    proofs.set(key, [...list, { checkpoint, index: at, path }]);
    return true;
  };

  const addSet = async (eventId, entries) => {
    const item = index.get(eventId);
    if (item === null) return false;
    const { scope, epoch } = item;
    const set = await createSet({ scope, epoch, entries });
    if (set.root !== item.root || set.count !== item.count) return false;
    sets.set(eventId, set);
    return true;
  };

  const viaSet = (header, digest) => {
    const { deviceId, opId, scope, userId } = header;
    for (const [eventId, set] of sets) {
      const item = index.get(eventId);
      const isSame =
        item !== null && item.scope === scope && item.userId === userId;
      if (isSame && set.find(deviceId, opId, digest) >= 0) return true;
    }
    return false;
  };

  const viaProof = async (header, digest) => {
    const { deviceId, opId, scope, userId } = header;
    const list = proofs.get(`${deviceId}/${opId}`) ?? [];
    const entry = { deviceId, opId, digest };
    for (const proof of list) {
      const checkpoint = index.get(proof.checkpoint);
      if (checkpoint === null || checkpoint.scope !== scope) continue;
      if (checkpoint.userId !== userId) continue;
      if (await verifyInclusion({ checkpoint, entry, proof })) return true;
    }
    return false;
  };

  const certified = async (header, digest) => {
    if (!isHex(digest, 32)) return false;
    if (viaSet(header, digest)) return true;
    return viaProof(header, digest);
  };

  return {
    addProof,
    addSet,
    certified,
    forget: (key) => proofs.delete(key),
    size: () => proofs.size + sets.size,
  };
};

export {
  MAX_LEAVES,
  MAX_PATH,
  RECOVERY_ID,
  RECOVERY_SALT,
  recoveryHash,
  anchorHash,
  keyOf,
  isEntry,
  createSet,
  issueCheckpoint,
  splitEntries,
  verifyInclusion,
  readCheckpoint,
  createIndex,
  createCertifier,
};
