import { fail, b64u, unb64u, isB64u, hasExactKeys } from './canonical.js';
import { randomBytes } from './suite.js';
import { isRandomId, isUserId, randomId } from './ids.js';
import { parseScope } from './scopes.js';

const VERSION = 1;
const KEY_BYTES = 32;
const MAX_KEYS = 2048;
const MAX_SHARED = 256;
const MAX_PER_EPOCH = 32;
const MAX_EPOCH = 0xffffffff;
const RECORD_NAMES = [
  'v',
  'scope',
  'owner',
  'epoch',
  'keyId',
  'key',
  'basis',
  'local',
  'shared',
];

const refOf = (entry) =>
  Object.freeze({
    scope: entry.scope,
    owner: entry.owner,
    epoch: entry.epoch,
    keyId: entry.keyId,
  });

const byEpoch = (a, b) => {
  if (a.epoch !== b.epoch) return a.epoch - b.epoch;
  if (a.keyId === b.keyId) return 0;
  return a.keyId < b.keyId ? -1 : 1;
};

const checkIdentity = (item) => {
  parseScope(item.scope);
  if (!isUserId(item.owner)) fail('keyring/owner');
  const isEpoch = Number.isSafeInteger(item.epoch) && item.epoch >= 0;
  if (!isEpoch || item.epoch > MAX_EPOCH) fail('keyring/epoch');
  if (!isRandomId(item.keyId)) fail('keyring/key-id');
};

const recordOf = (entry) => ({
  v: VERSION,
  scope: entry.scope,
  owner: entry.owner,
  epoch: entry.epoch,
  keyId: entry.keyId,
  key: b64u(entry.key),
  basis: entry.basis,
  local: entry.local,
  shared: [...entry.shared].sort(),
});

const entryOf = (record) => {
  if (!hasExactKeys(record, RECORD_NAMES)) fail('keyring/record');
  if (record.v !== VERSION) fail('keyring/version');
  checkIdentity(record);
  const isShared =
    Array.isArray(record.shared) &&
    record.shared.length <= MAX_SHARED &&
    record.shared.every((token) => typeof token === 'string');
  const isBasis = Number.isSafeInteger(record.basis) && record.basis >= 0;
  const isLocal = typeof record.local === 'boolean';
  const isKey = isB64u(record.key, KEY_BYTES);
  if (!isShared || !isBasis || !isLocal || !isKey) fail('keyring/record');
  const key = unb64u(record.key, KEY_BYTES);
  const shared = new Set(record.shared);
  const { scope, owner, epoch, keyId, basis, local } = record;
  return { scope, owner, epoch, keyId, key, basis, local, shared };
};

const isSameKey = (a, b) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
};

const archiveName = (entry) => `${entry.scope}/${entry.owner}/${entry.keyId}`;

const createKeyring = (options = {}) => {
  const {
    records = [],
    persist = async () => {},
    remove = async () => {},
  } = options;
  const entries = new Map();
  for (const record of records) {
    const entry = entryOf(record);
    entries.set(entry.keyId, entry);
  }

  const store = async (entry) => {
    if (entries.size >= MAX_KEYS && !entries.has(entry.keyId)) {
      fail('keyring/full');
    }
    await persist(recordOf(entry));
    entries.set(entry.keyId, entry);
  };

  const find = (scope, keyId) => {
    const entry = entries.get(keyId);
    if (entry === undefined || entry.scope !== scope) return null;
    return refOf(entry);
  };

  const chain = (scope, owner) => {
    const found = [];
    for (const entry of entries.values()) {
      const isChain = entry.scope === scope && entry.owner === owner;
      if (isChain) found.push(refOf(entry));
    }
    return found.sort(byEpoch);
  };

  const latest = (scope, owner) => chain(scope, owner).at(-1) ?? null;

  const owners = (scope) => {
    const found = new Set();
    for (const entry of entries.values()) {
      if (entry.scope === scope) found.add(entry.owner);
    }
    return [...found].sort();
  };

  const entryFor = (ref) => {
    const entry = entries.get(ref?.keyId);
    if (entry === undefined || entry.scope !== ref.scope) {
      return fail('keyring/unknown');
    }
    return entry;
  };

  const material = (ref) => entryFor(ref).key.slice();

  const add = async (item) => {
    checkIdentity(item);
    const isBytes = item.key instanceof Uint8Array;
    if (!isBytes || item.key.length !== KEY_BYTES) fail('keyring/key');
    const known = entries.get(item.keyId);
    if (known !== undefined) {
      const isSame =
        known.scope === item.scope &&
        known.owner === item.owner &&
        known.epoch === item.epoch &&
        isSameKey(known.key, item.key);
      if (!isSame) fail('keyring/conflict');
      return { ref: refOf(known), isNew: false };
    }
    const { scope, owner, epoch, keyId, basis = 0, local = false } = item;
    let sameEpoch = 0;
    for (const other of entries.values()) {
      const isSame =
        other.scope === scope && other.owner === owner && other.epoch === epoch;
      if (isSame) sameEpoch++;
    }
    if (sameEpoch >= MAX_PER_EPOCH) fail('keyring/epoch-full');
    const key = item.key.slice();
    const entry = { scope, owner, epoch, keyId, key, basis, local };
    entry.shared = new Set();
    await store(entry);
    return { ref: refOf(entry), isNew: true };
  };

  const generate = async ({ scope, owner, epoch, basis = 0 }) => {
    const last = latest(scope, owner);
    const next = epoch ?? (last === null ? 0 : last.epoch + 1);
    const key = randomBytes(KEY_BYTES);
    const keyId = randomId();
    const item = { scope, owner, epoch: next, keyId, key, basis, local: true };
    const { ref } = await add(item);
    return ref;
  };

  const markShared = async (ref, tokens) => {
    const entry = entryFor(ref);
    const shared = new Set([...entry.shared, ...tokens]);
    if (shared.size > MAX_SHARED) fail('keyring/shared');
    await store({ ...entry, shared });
    entry.shared = shared;
  };

  const meta = (ref) => {
    const { basis, local, shared } = entryFor(ref);
    return { basis, local, shared: new Set(shared) };
  };

  const forget = async (scope) => {
    const gone = [...entries.values()].filter((item) => item.scope === scope);
    for (const entry of gone) {
      await remove(entry.keyId);
      entries.delete(entry.keyId);
    }
    return gone.length;
  };

  const archiveItems = (scope) => {
    const all = [...entries.values()];
    const picked =
      scope === undefined ? all : all.filter((e) => e.scope === scope);
    const sorted = picked.sort(byEpoch);
    return sorted.map((entry) => ({
      scope: archiveName(entry),
      epoch: entry.epoch,
      key: entry.key.slice(),
    }));
  };

  const restoreItems = async (items) => {
    let added = 0;
    for (const item of items) {
      const [scope, owner, keyId, ...rest] = item.scope.split('/');
      if (rest.length > 0 || keyId === undefined) fail('keyring/archive');
      const { epoch, key } = item;
      const result = await add({ scope, owner, epoch, keyId, key });
      if (result.isNew) added++;
    }
    return added;
  };

  return {
    size: () => entries.size,
    scopes: () => [...new Set([...entries.values()].map((e) => e.scope))],
    find,
    chain,
    latest,
    owners,
    material,
    add,
    generate,
    markShared,
    meta,
    forget,
    archiveItems,
    restoreItems,
  };
};

export { MAX_KEYS, createKeyring };
