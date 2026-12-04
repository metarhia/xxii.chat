import {
  utf8,
  hex,
  canonicalText,
  parseCanonical,
  isPlainObject,
  hasExactKeys,
  isHex,
} from './canonical.js';
import { SUITE, hashBody } from './suite.js';
import { checkKeyset, buildKeyset, importKeyset } from './device-keys.js';
import { createKeyset, wipeKeys } from './device-keys.js';
import { readGenesis, GENESIS_MAX_BYTES } from './identity-records.js';
import { isDeviceId, isUserId, randomId } from './ids.js';

const VERSION = 1;
const IDENTITY_DIRECTORY = 'identity';
const IDENTITY_LOCK = 'xxii:identity';
const SLOT_FILES = { a: 'slot-a', b: 'slot-b' };
const COMMIT_FILE = 'commit';
const METADATA_FILE = 'metadata';
const GENESIS_FILE = 'genesis';
const ENROLLMENT_FILE = 'enrollment';
const RETIRED_DIRECTORY = 'retired';
const KEYRING_DIRECTORY = 'keyring';
const SMALL_MAX_BYTES = 512;
const KEYSET_FILE_MAX_BYTES = 1024;
const MAX_GENERATE = 4;
const MARKER_KEYS = ['v', 'seq', 'slot', 'check', 'mark'];
const METADATA_KEYS = ['v', 'suite', 'state', 'deviceId', 'created'];
const ENROLLMENT_KEYS = ['v', 'userId', 'genesis', 'policy', 'id', 'from'];
const ENROLLMENT_ALL = ENROLLMENT_KEYS.concat('at', 'mark');
const ENROLLMENT_VERSION = 2;
const ENROLLMENT_MAX_BYTES = 4096;
const POLICIES = ['merge', 'replace'];
const STATES = ['keys-committed', 'ready'];
const PERSISTED = ['granted', 'denied', 'unsupported', 'error'];

const deny = (code, reason, cause) => {
  const error = new Error(`${code}: ${reason}`, { cause });
  error.code = code;
  error.reason = reason;
  throw error;
};

const textOf = (value) => utf8(canonicalText(value));

const markOf = async (body, max = 512) =>
  hex(await hashBody('keyset', body, max));

const sealed = async (body, max) => ({
  ...body,
  mark: await markOf(body, max),
});

const withoutMark = (record) => {
  const body = {};
  for (const name in record) {
    if (name !== 'mark') body[name] = record[name];
  }
  return body;
};

const isSealed = async (record, max) => {
  const mark = await markOf(withoutMark(record), max);
  return mark === record.mark;
};

const isAvailable = (env) =>
  typeof env?.locks?.request === 'function' && Boolean(env?.store);

const withIdentityLock = async (env, run, mode = 'exclusive') => {
  if (!isAvailable(env)) deny('identity/unavailable', 'locks');
  const options = { mode };
  return env.locks.request(IDENTITY_LOCK, options, run);
};

const attempt = async (promise) => {
  try {
    return { value: await promise };
  } catch (error) {
    return { error };
  }
};

const put = async (env, name, bytes) => {
  const written = await attempt(env.store.write(name, bytes));
  if (written.error) deny('identity/write-failed', name, written.error);
  const stored = await env.store.read(name);
  const isSame =
    stored !== null &&
    stored.length === bytes.length &&
    stored.every((byte, i) => byte === bytes[i]);
  if (!isSame) deny('identity/write-failed', `${name} read-back`);
};

const readRecord = async (store, name, maxBytes) => {
  const bytes = await store.read(name);
  if (bytes === null) return { state: 'absent' };
  try {
    return { state: 'valid', value: parseCanonical(bytes, maxBytes) };
  } catch {
    return { state: 'invalid' };
  }
};

const readMarker = async (store) => {
  const found = await readRecord(store, COMMIT_FILE, SMALL_MAX_BYTES);
  if (found.state !== 'valid') return found;
  const marker = found.value;
  const isShaped =
    hasExactKeys(marker, MARKER_KEYS) &&
    marker.v === VERSION &&
    Number.isSafeInteger(marker.seq) &&
    marker.seq >= 1 &&
    Object.hasOwn(SLOT_FILES, marker.slot) &&
    isHex(marker.check, 32);
  if (!isShaped) return { state: 'invalid' };
  const isMarked = await isSealed(marker);
  return isMarked ? found : { state: 'invalid' };
};

const isMetadata = (meta) => {
  const optional = ['userId', 'persisted', 'persistedAt'];
  const all = METADATA_KEYS.concat('mark', optional);
  const keys = Object.keys(meta);
  const isKnown = keys.every((name) => all.includes(name));
  const hasAll = METADATA_KEYS.concat('mark').every((n) => keys.includes(n));
  if (!isKnown || !hasAll) return false;
  const isUser = meta.userId === undefined || isUserId(meta.userId);
  const isPersisted = PERSISTED.includes(meta.persisted ?? 'error');
  const isReady = meta.state !== 'ready' || meta.userId !== undefined;
  return (
    meta.v === VERSION &&
    meta.suite === SUITE &&
    STATES.includes(meta.state) &&
    isDeviceId(meta.deviceId) &&
    Number.isSafeInteger(meta.created) &&
    isUser &&
    isPersisted &&
    isReady
  );
};

const readMetadata = async (store) => {
  const found = await readRecord(store, METADATA_FILE, SMALL_MAX_BYTES);
  if (found.state !== 'valid') return found;
  const meta = found.value;
  if (!isPlainObject(meta) || !isMetadata(meta)) return { state: 'invalid' };
  const isSignedOff = await isSealed(meta);
  return isSignedOff ? found : { state: 'invalid' };
};

const readSlot = async (store, slot) => {
  const bytes = await store.read(SLOT_FILES[slot]);
  if (bytes === null) return { state: 'absent', slot };
  if (bytes.length > KEYSET_FILE_MAX_BYTES) return { state: 'invalid', slot };
  try {
    return { state: 'valid', slot, checked: await checkKeyset(bytes) };
  } catch {
    return { state: 'invalid', slot };
  }
};

const readGenesisFile = async (store) => {
  const bytes = await store.read(GENESIS_FILE);
  if (bytes === null) return { state: 'absent' };
  try {
    return { state: 'valid', value: await readGenesis(bytes) };
  } catch {
    return { state: 'invalid' };
  }
};

const readEnrollment = async (store) => {
  const found = await readRecord(store, ENROLLMENT_FILE, ENROLLMENT_MAX_BYTES);
  if (found.state !== 'valid') return found;
  const record = found.value;
  const isShaped =
    hasExactKeys(record, ENROLLMENT_ALL) &&
    record.v === ENROLLMENT_VERSION &&
    isUserId(record.userId) &&
    isUserId(record.from) &&
    POLICIES.includes(record.policy) &&
    typeof record.genesis === 'string' &&
    Number.isSafeInteger(record.at);
  if (!isShaped) return { state: 'invalid' };
  const isMarked = await isSealed(record, ENROLLMENT_MAX_BYTES);
  if (!isMarked) return { state: 'invalid' };
  try {
    const genesis = await readGenesis(record.genesis);
    if (genesis.userId !== record.userId) return { state: 'invalid' };
  } catch {
    return { state: 'invalid' };
  }
  return found;
};

const readRetired = async (store) =>
  new Set(await store.list(RETIRED_DIRECTORY));

const readAll = async (store) => {
  const commit = await readMarker(store);
  const slots = [await readSlot(store, 'a'), await readSlot(store, 'b')];
  const metadata = await readMetadata(store);
  const genesis = await readGenesisFile(store);
  const retired = await readRetired(store);
  return { commit, slots, metadata, genesis, retired };
};

const pickSlot = ({ commit, slots, metadata }) => {
  const good = slots.filter((slot) => slot.state === 'valid');
  const named = commit.state === 'valid' ? commit.value : null;
  const slot = named ? slots.find((item) => item.slot === named.slot) : null;
  const isNamed =
    slot?.state === 'valid' &&
    slot.checked.record.check === named.check &&
    slot.checked.record.seq === named.seq;
  if (isNamed) return { slot, isCommitted: true };
  const expected = metadata.state === 'valid' ? metadata.value.deviceId : '';
  const matching = good.filter(
    (item) => !expected || item.checked.deviceId === expected,
  );
  const devices = new Set(matching.map((item) => item.checked.deviceId));
  if (devices.size > 1) return { conflict: true };
  const seqOf = (item) => item.checked.record.seq;
  const best = matching.toSorted((x, y) => seqOf(y) - seqOf(x))[0];
  return { slot: best ?? null, isCommitted: false };
};

const hasEvidence = ({ commit, metadata, genesis }) =>
  commit.state !== 'absent' ||
  metadata.state !== 'absent' ||
  genesis.state !== 'absent';

const reconcile = (state, deviceId) => {
  const { metadata, genesis } = state;
  const meta = metadata.state === 'valid' ? metadata.value : null;
  if (meta && meta.deviceId !== deviceId) {
    return { fault: 'corrupt', reason: 'metadata-mismatch' };
  }
  if (genesis.state === 'invalid') {
    return { fault: 'corrupt', reason: 'genesis-invalid' };
  }
  if (genesis.state === 'valid') {
    const { userId, device } = genesis.value;
    if (device.deviceId !== deviceId) {
      return { fault: 'corrupt', reason: 'genesis-mismatch' };
    }
    const isListed = meta?.state === 'ready';
    if (isListed && meta.userId !== userId) {
      return { fault: 'corrupt', reason: 'metadata-mismatch' };
    }
    return { writeMetadata: !isListed, userId };
  }
  if (meta?.state === 'ready') {
    return { fault: 'lost', reason: 'genesis-missing' };
  }
  return { writeMetadata: meta === null, userId: '' };
};

const classify = (state) => {
  const picked = pickSlot(state);
  if (picked.conflict) return { status: 'corrupt', reason: 'slots-conflict' };
  if (!picked.slot) {
    if (!hasEvidence(state)) return { status: 'fresh' };
    const hasFiles = state.slots.some((slot) => slot.state !== 'absent');
    if (hasFiles) return { status: 'corrupt', reason: 'slot-invalid' };
    return { status: 'lost', reason: 'slot-missing' };
  }
  const { checked } = picked.slot;
  const slot = picked.slot.slot;
  const { deviceId } = checked;
  if (state.retired.has(deviceId)) return { status: 'retired', checked };
  const result = reconcile(state, deviceId);
  if (result.fault) return { status: result.fault, reason: result.reason };
  const needsCommit = !picked.isCommitted;
  const status = needsCommit ? 'recoverable' : 'complete';
  const { writeMetadata, userId } = result;
  const plan = { status, checked, slot, needsCommit };
  return { ...plan, writeMetadata, userId };
};

const markerOf = (record, slot) =>
  sealed({ v: VERSION, seq: record.seq, slot, check: record.check });

const metadataOf = (fields) => {
  const body = { v: VERSION, suite: SUITE, ...fields };
  return sealed(body);
};

const writeMarker = async (env, record, slot) => {
  const marker = await markerOf(record, slot);
  await put(env, COMMIT_FILE, textOf(marker));
  const read = await readMarker(env.store);
  if (read.state !== 'valid') deny('identity/write-failed', COMMIT_FILE);
};

const writeMetadata = async (env, fields) => {
  const record = await metadataOf(fields);
  await put(env, METADATA_FILE, textOf(record));
};

const requestPersistence = async (env) => {
  if (typeof env.persist !== 'function') return 'unsupported';
  try {
    const granted = await env.persist();
    return granted === true || granted === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'error';
  }
};

const otherSlot = (slot) => (slot === 'a' ? 'b' : 'a');

const commitKeyset = async (env, built, committedSlot) => {
  const slot = committedSlot ? otherSlot(committedSlot) : 'a';
  const bytes = utf8(built.text);
  await put(env, SLOT_FILES[slot], bytes);
  const stored = await readSlot(env.store, slot);
  if (stored.state !== 'valid') deny('identity/write-failed', SLOT_FILES[slot]);
  await writeMarker(env, built.record, slot);
  return slot;
};

const freshKeyset = async (env, retired) => {
  const create = env.create ?? createKeyset;
  const now = env.now ?? Date.now;
  for (let attempts = 0; attempts < MAX_GENERATE; attempts++) {
    const built = await create({ seq: 1, createdAt: now() });
    if (!retired.has(built.deviceId)) return built;
  }
  return deny('identity/unavailable', 'generator');
};

const initialize = async (env, retired) => {
  const built = await freshKeyset(env, retired);
  await commitKeyset(env, built, '');
  const persisted = await requestPersistence(env);
  const persistedAt = (env.now ?? Date.now)();
  const { deviceId, record } = built;
  const created = record.createdAt;
  const state = 'keys-committed';
  await writeMetadata(env, {
    state,
    deviceId,
    created,
    persisted,
    persistedAt,
  });
  return { checked: await checkKeyset(built.text), userId: '', isNew: true };
};

const metadataFields = (checked, userId, previous) => {
  const { deviceId, record } = checked;
  const base = { deviceId, created: record.createdAt };
  const kept = {};
  if (previous) {
    kept.persisted = previous.persisted;
    kept.persistedAt = previous.persistedAt;
  }
  if (userId) return { ...base, ...kept, state: 'ready', userId };
  return { ...base, ...kept, state: 'keys-committed' };
};

const finish = async (env, plan, state) => {
  const { checked, slot, userId } = plan;
  if (plan.needsCommit) await writeMarker(env, checked.record, slot);
  if (plan.writeMetadata) {
    const previous = state.metadata.value;
    await writeMetadata(env, metadataFields(checked, userId, previous));
  }
  return { checked, userId, isNew: false };
};

const loadGenesisText = async (store) => {
  const bytes = await store.read(GENESIS_FILE);
  return bytes === null ? null : new TextDecoder().decode(bytes);
};

const removeAll = async (env) => {
  const { store } = env;
  await store.remove(ENROLLMENT_FILE);
  await store.remove(GENESIS_FILE);
  await store.remove(METADATA_FILE);
  await store.remove(COMMIT_FILE);
  await store.remove(SLOT_FILES.a);
  await store.remove(SLOT_FILES.b);
  for (const name of await store.list(KEYRING_DIRECTORY)) {
    await store.remove(`${KEYRING_DIRECTORY}/${name}`);
  }
};

const planOf = (state) => {
  const plan = classify(state);
  if (plan.status === 'lost') deny('identity/lost', plan.reason);
  if (plan.status === 'corrupt') deny('identity/corrupt', plan.reason);
  return plan;
};

const openLocked = async (env) => {
  const state = await readAll(env.store);
  const plan = planOf(state);
  let done = null;
  if (plan.status === 'fresh') {
    done = await initialize(env, state.retired);
  } else if (plan.status === 'retired') {
    await removeAll(env);
    done = await initialize(env, state.retired);
  } else {
    done = await finish(env, plan, state);
  }
  const keys = await importKeyset(done.checked);
  const record = done.checked.record;
  const after = await readMetadata(env.store);
  const persisted = after.value?.persisted ?? 'unsupported';
  const genesisText = await loadGenesisText(env.store);
  const enrolled = await readEnrollment(env.store);
  if (enrolled.state === 'invalid') deny('identity/corrupt', 'enrollment');
  const enrollment = enrolled.state === 'valid' ? enrolled.value : null;
  const { userId, isNew } = done;
  const seq = record.seq;
  const createdAt = record.createdAt;
  wipeKeys({ sign: done.checked.sign, enc: done.checked.enc });
  const extra = { genesisText, userId, enrollment };
  return { keys, seq, createdAt, isNew, persisted, ...extra };
};

const saveLocked = async (env, text) => {
  const state = await readAll(env.store);
  const plan = planOf(state);
  const isKeyed = plan.status === 'complete' || plan.status === 'recoverable';
  if (!isKeyed) deny('identity/unavailable', 'no-keys');
  const bytes = utf8(text);
  if (bytes.length > GENESIS_MAX_BYTES) deny('identity/genesis', 'size');
  const genesis = await readGenesis(bytes);
  const { deviceId } = plan.checked;
  if (genesis.device.deviceId !== deviceId) {
    deny('identity/genesis', 'device-mismatch');
  }
  if (state.genesis.state === 'valid') {
    const existing = state.genesis.value.userId;
    if (existing !== genesis.userId) deny('identity/genesis', 'exists');
  }
  if (plan.needsCommit) await writeMarker(env, plan.checked.record, plan.slot);
  await put(env, GENESIS_FILE, bytes);
  const previous = state.metadata.value;
  const fields = metadataFields(plan.checked, genesis.userId, previous);
  await writeMetadata(env, fields);
  return genesis.userId;
};

const enrollLocked = async (env, fields) => {
  const state = await readAll(env.store);
  const plan = planOf(state);
  const isKeyed = plan.status === 'complete' || plan.status === 'recoverable';
  if (!isKeyed) deny('identity/unavailable', 'no-keys');
  if (state.genesis.state !== 'valid') deny('identity/enroll', 'genesis');
  const { userId, genesis, policy, id, from } = fields;
  const at = (env.now ?? Date.now)();
  const body = { v: ENROLLMENT_VERSION, userId, genesis, policy, id, from, at };
  const stored = await sealed(body, ENROLLMENT_MAX_BYTES);
  const bytes = utf8(canonicalText(stored));
  if (bytes.length > ENROLLMENT_MAX_BYTES) deny('identity/enroll', 'size');
  const read = await readGenesis(genesis);
  if (read.userId !== userId) deny('identity/enroll', 'user');
  if (!POLICIES.includes(policy)) deny('identity/enroll', 'policy');
  if (plan.needsCommit) await writeMarker(env, plan.checked.record, plan.slot);
  await put(env, ENROLLMENT_FILE, bytes);
  const after = await readEnrollment(env.store);
  if (after.state !== 'valid') deny('identity/write-failed', ENROLLMENT_FILE);
  return after.value;
};

const withGenesis = async (env, opened, make) => {
  if (opened.genesisText !== null || !make) return opened;
  const text = await make(opened.keys);
  const userId = await saveLocked(env, text);
  return { ...opened, genesisText: text, userId };
};

const openIdentity = (env, make) =>
  withIdentityLock(env, async () =>
    withGenesis(env, await openLocked(env), make),
  );

const saveEnrollment = (env, fields) =>
  withIdentityLock(env, () => enrollLocked(env, fields));

const saveGenesis = (env, text) =>
  withIdentityLock(env, () => saveLocked(env, text));

const rewriteLocked = async (env) => {
  const state = await readAll(env.store);
  const plan = planOf(state);
  const isReady = plan.status === 'complete' || plan.status === 'recoverable';
  if (!isReady) deny('identity/unavailable', 'no-keys');
  const { checked } = plan;
  if (plan.needsCommit) await writeMarker(env, checked.record, plan.slot);
  const { sign, enc, record } = checked;
  const keys = { sign, enc };
  const seq = record.seq + 1;
  const built = await buildKeyset({ keys, seq, createdAt: record.createdAt });
  await commitKeyset(env, built, plan.slot);
  return seq;
};

const rewriteKeyset = (env) => withIdentityLock(env, () => rewriteLocked(env));

const retire = async (env, state) => {
  const plan = classify(state);
  const known = plan.checked?.deviceId ?? state.metadata.value?.deviceId;
  const name = isDeviceId(known) ? known : `unknown-${randomId()}`;
  const record = { v: VERSION, deviceId: name, at: (env.now ?? Date.now)() };
  await put(env, `${RETIRED_DIRECTORY}/${name}`, textOf(record));
};

const resetLocked = async (env) => {
  const state = await readAll(env.store);
  await retire(env, state);
  await removeAll(env);
  return openLocked(env);
};

const resetIdentity = (env, make) =>
  withIdentityLock(env, async () =>
    withGenesis(env, await resetLocked(env), make),
  );

const inspectIdentity = (env) =>
  withIdentityLock(
    env,
    async () => {
      const plan = classify(await readAll(env.store));
      const { status, reason = '' } = plan;
      return { status, reason, deviceId: plan.checked?.deviceId ?? '' };
    },
    'shared',
  );

const retiredIds = async (env) =>
  withIdentityLock(
    env,
    async () => (await env.store.list(RETIRED_DIRECTORY)).toSorted(),
    'shared',
  );

export {
  VERSION,
  IDENTITY_DIRECTORY,
  IDENTITY_LOCK,
  SLOT_FILES,
  COMMIT_FILE,
  METADATA_FILE,
  GENESIS_FILE,
  ENROLLMENT_FILE,
  RETIRED_DIRECTORY,
  KEYRING_DIRECTORY,
  deny,
  withIdentityLock,
  openIdentity,
  saveGenesis,
  saveEnrollment,
  rewriteKeyset,
  resetIdentity,
  inspectIdentity,
  retiredIds,
};
