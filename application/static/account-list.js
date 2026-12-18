import { fail, b64u, unb64u, isB64u, isHex, hex } from './canonical.js';
import { canonicalText, isUserText, isPlainObject } from './canonical.js';
import { hasExactKeys } from './canonical.js';
import { hashBody, isAgreementPublic, sign, verify } from './suite.js';
import { toRecord, bodyOf } from './identity-records.js';
import { deviceIdOf } from './ids.js';
import { makeKey, checkKey, sealSeedFor } from './account-keys.js';

const VERSION = 2;
const DESCRIPTOR_VERSION = 1;
const EVENT_MAX_BYTES = 8192;
const POP_MAX_BYTES = 1024;
const SEALED_BYTES = 48;
const MAX_DEVICES = 32;
const NAME_MAX_BYTES = 64;
const NAME_MAX_POINTS = 32;
const RECOVERY = 'recovery';
const FIRST_PERIOD = 1;
const KINDS = ['full', 'storage'];
const DEVICE_KEYS = ['v', 'deviceId', 'sign', 'enc', 'name', 'kind'];
const LINK = ['v', 'userId', 'prev', 'action', 'issuer'];

const FIELDS = new Map([
  ['genesis', ['v', 'action', 'issuer', 'device', 'recovery', 'key']],
  ['add', [...LINK, 'device', 'pop']],
  ['remove', [...LINK, 'deviceId']],
  ['admin', [...LINK, 'to', 'pop']],
  ['recovery', [...LINK, 'recovery', 'key']],
  ['recover', [...LINK, 'device', 'pop', 'keep', 'recovery', 'key']],
]);

const isPublic = (text) => isB64u(text, 32) && isAgreementPublic(unb64u(text));

const isSeal = (pair) =>
  Array.isArray(pair) &&
  pair.length === 2 &&
  isB64u(pair[0], 32) &&
  isB64u(pair[1], SEALED_BYTES);

const isIdList = (list) =>
  Array.isArray(list) &&
  list.length < MAX_DEVICES &&
  list.every((id, i) => isHex(id, 32) && (i === 0 || list[i - 1] < id));

const has = (record, name) => Object.hasOwn(record, name);

const isIdField = (record, name) =>
  !has(record, name) || isHex(record[name], 32);

const checkDevice = async (device) => {
  if (!hasExactKeys(device, DEVICE_KEYS)) fail('account/shape');
  const isShape =
    device.v === DESCRIPTOR_VERSION &&
    KINDS.includes(device.kind) &&
    isB64u(device.sign, 32) &&
    isPublic(device.enc) &&
    isUserText(device.name, NAME_MAX_BYTES, NAME_MAX_POINTS);
  if (!isShape) fail('account/shape');
  const expected = await deviceIdOf(unb64u(device.sign));
  if (device.deviceId !== expected) fail('account/shape');
};

const checkRecovery = (recovery) => {
  const isShape =
    hasExactKeys(recovery, ['sign', 'enc']) &&
    isB64u(recovery.sign, 32) &&
    isPublic(recovery.enc);
  if (!isShape) fail('account/shape');
};

const fieldsOf = (record) => {
  const names = FIELDS.get(record.action);
  if (names === undefined) fail('account/shape');
  const isFull = record.device?.kind === 'full';
  if (record.action === 'add' && isFull) return [...names, 'seal'];
  const isKeyed = record.action === 'remove' && has(record, 'key');
  return isKeyed ? [...names, 'key'] : names;
};

const isLinked = (record) => {
  if (record.action === 'genesis') return true;
  return isHex(record.userId, 32) && isHex(record.prev, 32);
};

const isIssuer = (record) => {
  if (record.action === 'recover') return record.issuer === RECOVERY;
  return isHex(record.issuer, 32);
};

const isPayload = (record) =>
  (!has(record, 'pop') || isB64u(record.pop, 64)) &&
  (!has(record, 'seal') || isSeal(record.seal)) &&
  (!has(record, 'keep') || isIdList(record.keep)) &&
  isIdField(record, 'deviceId') &&
  isIdField(record, 'to');

const checkRecord = async (record) => {
  if (!isPlainObject(record)) fail('account/shape');
  if (!hasExactKeys(record, [...fieldsOf(record), 'sig'])) {
    fail('account/shape');
  }
  const isShape =
    record.v === VERSION &&
    isB64u(record.sig, 64) &&
    isLinked(record) &&
    isIssuer(record) &&
    isPayload(record);
  if (!isShape) fail('account/shape');
  if (has(record, 'device')) await checkDevice(record.device);
  if (has(record, 'recovery')) checkRecovery(record.recovery);
};

const idOf = async (purpose, body) =>
  hex(await hashBody(purpose, body, EVENT_MAX_BYTES));

const readEvent = async (input) => {
  let record;
  try {
    record = toRecord(input, EVENT_MAX_BYTES);
  } catch {
    return fail('account/size');
  }
  await checkRecord(record);
  const body = bodyOf(record);
  const isGenesis = record.action === 'genesis';
  const eventId = await idOf(isGenesis ? 'user-id' : 'event-id', body);
  return { record, body, eventId };
};

const eventIdOf = async (input) => (await readEvent(input)).eventId;

const deviceOf = (state, deviceId) =>
  state.devices.find((device) => device.deviceId === deviceId) ?? null;

const isPresent = (device) => device !== null && device.removed === 0;

const isFullAt = (state, deviceId, period) => {
  const device = deviceOf(state, deviceId);
  if (device === null || device.kind !== 'full') return false;
  const isRemoved = device.removed !== 0 && period > device.removed;
  return device.added <= period && !isRemoved;
};

const fullDevices = (state) =>
  state.devices
    .filter((device) => device.kind === 'full' && device.removed === 0)
    .map((device) => device.deviceId);

const presentCount = (state) =>
  state.devices.filter((device) => device.removed === 0).length;

const entryOf = (device, period) => ({
  deviceId: device.deviceId,
  kind: device.kind,
  sign: device.sign,
  enc: device.enc,
  name: device.name,
  added: period,
  removed: 0,
});

const byId = (a, b) => (a.deviceId < b.deviceId ? -1 : 1);

const withDevice = (devices, entry) => [...devices, entry].toSorted(byId);

const verifySig = async (key, body, sig) => {
  const signature = unb64u(sig, 64);
  const isValid = await verify(key, 'event', body, signature, EVENT_MAX_BYTES);
  if (!isValid) fail('account/issuer');
};

const BOUND = ['add', 'recover'];

const descriptorHash = async (device) =>
  hex(await hashBody('device', device, POP_MAX_BYTES));

const popBody = async (userId, action, device) => {
  const body = { userId, deviceId: device.deviceId, action };
  if (!BOUND.includes(action)) return body;
  return { ...body, device: await descriptorHash(device) };
};

const verifyPop = async (record, device) => {
  const body = await popBody(record.userId, record.action, device);
  const signature = unb64u(record.pop, 64);
  const key = unb64u(device.sign);
  const purpose = 'device-pop';
  const isValid = await verify(key, purpose, body, signature, POP_MAX_BYTES);
  if (!isValid) fail('account/pop');
};

const checkAccountKey = (key, number, devices) => {
  try {
    checkKey(key, { number, devices });
  } catch {
    fail('account/key');
  }
};

const checkNew = (state, device) => {
  if (deviceOf(state, device.deviceId) !== null) {
    fail('account/known-device');
  }
  if (presentCount(state) >= MAX_DEVICES) fail('account/device');
};

const keyed = (state, key, devices) => {
  const number = state.number + 1;
  checkAccountKey(key, number, devices);
  return { number, public: key.public };
};

const applyAdd = async (state, record, period) => {
  const { device } = record;
  checkNew(state, device);
  await verifyPop(record, device);
  const devices = withDevice(state.devices, entryOf(device, period));
  return { devices };
};

const applyRemove = (state, record, period) => {
  if (record.deviceId === state.admin) fail('account/admin');
  const found = deviceOf(state, record.deviceId);
  if (!isPresent(found)) fail('account/device');
  const isFull = found.kind === 'full';
  if (isFull !== has(record, 'key')) fail('account/key');
  const devices = state.devices.map((device) =>
    device === found ? { ...device, removed: period } : device,
  );
  if (!isFull) return { devices };
  const after = fullDevices({ ...state, devices });
  return { devices, ...keyed(state, record.key, after) };
};

const applyAdmin = async (state, record) => {
  const target = deviceOf(state, record.to);
  const isFull = isPresent(target) && target.kind === 'full';
  if (!isFull || record.to === state.admin) fail('account/device');
  await verifyPop(record, target);
  return { admin: record.to };
};

const applyRecovery = (state, record) => {
  const { recovery } = record;
  return { recovery, ...keyed(state, record.key, fullDevices(state)) };
};

const applyRecover = async (state, record, period) => {
  const { device, keep } = record;
  checkNew(state, device);
  if (device.kind !== 'full') fail('account/device');
  const isKept = keep.every((id) => isPresent(deviceOf(state, id)));
  if (!isKept) fail('account/device');
  await verifyPop(record, device);
  const leaves = (entry) =>
    entry.removed === 0 && !keep.includes(entry.deviceId);
  const removed = (entry) =>
    leaves(entry) ? { ...entry, removed: period } : entry;
  const kept = state.devices.map(removed);
  const devices = withDevice(kept, entryOf(device, period));
  const after = fullDevices({ ...state, devices });
  const { recovery } = record;
  const admin = device.deviceId;
  return { devices, admin, recovery, ...keyed(state, record.key, after) };
};

const HANDLERS = new Map([
  ['add', applyAdd],
  ['remove', applyRemove],
  ['admin', applyAdmin],
  ['recovery', applyRecovery],
  ['recover', applyRecover],
]);

const issuerKey = (state, record) => {
  if (record.issuer === RECOVERY) return unb64u(state.recovery.sign);
  if (record.issuer !== state.admin) fail('account/issuer');
  return unb64u(deviceOf(state, state.admin).sign);
};

const startState = async (input, period = FIRST_PERIOD) => {
  const { record, body, eventId } = await readEvent(input);
  if (record.action !== 'genesis') fail('account/shape');
  const { device, recovery, key } = record;
  const isOwn = device.kind === 'full' && record.issuer === device.deviceId;
  if (!isOwn) fail('account/issuer');
  await verifySig(unb64u(device.sign), body, record.sig);
  checkAccountKey(key, 0, [device.deviceId]);
  const state = {
    userId: eventId,
    seq: 1,
    head: eventId,
    number: 0,
    public: key.public,
    admin: device.deviceId,
    recovery,
    devices: [entryOf(device, period)],
  };
  return { state, eventId };
};

const applyEvent = async (state, input, period = FIRST_PERIOD) => {
  const { record, body, eventId } = await readEvent(input);
  if (record.action === 'genesis') fail('account/shape');
  if (record.userId !== state.userId) fail('account/user');
  if (record.prev !== state.head) fail('entry/prior');
  await verifySig(issuerKey(state, record), body, record.sig);
  const changes = await HANDLERS.get(record.action)(state, record, period);
  const seq = state.seq + 1;
  const next = { ...state, ...changes, seq, head: eventId };
  return { state: next, eventId };
};

// An event after `prev` that the present administrator or recovery key
// of `state` signed
const verifyIssuer = async (state, input, prev) => {
  const { record, body, eventId } = await readEvent(input);
  if (record.action === 'genesis') fail('account/shape');
  if (record.userId !== state.userId) fail('account/user');
  if (record.prev !== prev) fail('entry/prior');
  await verifySig(issuerKey(state, record), body, record.sig);
  return { record, eventId };
};

const replay = async (texts, periods = [], from = null) => {
  let state = from;
  for (let i = 0; i < texts.length; i++) {
    const period = periods[i] ?? FIRST_PERIOD;
    const applied =
      state === null
        ? await startState(texts[i], period)
        : await applyEvent(state, texts[i], period);
    state = applied.state;
  }
  return state;
};

const signEvent = async (body, signPrivate) => {
  const signature = await sign(signPrivate, 'event', body, EVENT_MAX_BYTES);
  return canonicalText({ ...body, sig: b64u(signature) });
};

const signPop = async (options) => {
  const { userId, action, signPrivate } = options;
  const { device = { deviceId: options.deviceId } } = options;
  const isBound = BOUND.includes(action);
  if (isBound && !Object.hasOwn(device, 'sign')) fail('account/pop');
  const body = await popBody(userId, action, device);
  return b64u(await sign(signPrivate, 'device-pop', body, POP_MAX_BYTES));
};

const linkOf = (state, action, issuer) => ({
  v: VERSION,
  userId: state.userId,
  prev: state.head,
  action,
  issuer,
});

const created = async (state, text) => {
  const applied = await applyEvent(state, text);
  return { text, eventId: applied.eventId, state: applied.state };
};

const encsOf = (state, ids) =>
  ids.map((deviceId) => ({ deviceId, enc: deviceOf(state, deviceId).enc }));

const nextKey = (state, devices, recovery, seed) =>
  makeKey({
    userId: state.userId,
    number: state.number + 1,
    devices,
    recovery,
    priorSeed: seed,
  });

const createGenesis = async (options) => {
  const { device, signPrivate, recovery } = options;
  const devices = [{ deviceId: device.deviceId, enc: device.enc }];
  const made = await makeKey({
    userId: '',
    number: 0,
    devices,
    recovery: recovery.enc,
    priorSeed: null,
  });
  const issuer = device.deviceId;
  const body = { v: VERSION, action: 'genesis', issuer, device, recovery };
  const text = await signEvent({ ...body, key: made.key }, signPrivate);
  const { state, eventId } = await startState(text);
  return { text, eventId, state, seed: made.seed };
};

const createAdd = async (options) => {
  const { state, issuer, signPrivate, device, pop, seed } = options;
  const body = { ...linkOf(state, 'add', issuer), device, pop };
  if (device.kind === 'full') {
    const { userId, number } = state;
    const to = device.deviceId;
    body.seal = await sealSeedFor(userId, number, to, device.enc, seed);
  }
  return created(state, await signEvent(body, signPrivate));
};

const createRemove = async (options) => {
  const { state, issuer, signPrivate, deviceId, seed = null } = options;
  const body = { ...linkOf(state, 'remove', issuer), deviceId };
  let made = null;
  if (deviceOf(state, deviceId)?.kind === 'full') {
    const kept = fullDevices(state).filter((id) => id !== deviceId);
    const devices = encsOf(state, kept);
    made = await nextKey(state, devices, state.recovery.enc, seed);
    body.key = made.key;
  }
  const result = await created(state, await signEvent(body, signPrivate));
  return { ...result, seed: made?.seed ?? seed };
};

const createAdmin = async (options) => {
  const { state, issuer, signPrivate, to, pop } = options;
  const body = { ...linkOf(state, 'admin', issuer), to, pop };
  return created(state, await signEvent(body, signPrivate));
};

const createRecovery = async (options) => {
  const { state, issuer, signPrivate, recovery, seed } = options;
  const devices = encsOf(state, fullDevices(state));
  const made = await nextKey(state, devices, recovery.enc, seed);
  const link = linkOf(state, 'recovery', issuer);
  const body = { ...link, recovery, key: made.key };
  const result = await created(state, await signEvent(body, signPrivate));
  return { ...result, seed: made.seed };
};

const createRecover = async (options) => {
  const { state, recoveryPrivate, device, pop, keep } = options;
  const { recovery, seed } = options;
  const kept = keep.filter((id) => deviceOf(state, id)?.kind === 'full');
  const own = { deviceId: device.deviceId, enc: device.enc };
  const devices = [...encsOf(state, kept), own];
  const made = await nextKey(state, devices, recovery.enc, seed);
  const link = linkOf(state, 'recover', RECOVERY);
  const body = { ...link, device, pop, keep, recovery, key: made.key };
  const result = await created(state, await signEvent(body, recoveryPrivate));
  return { ...result, seed: made.seed };
};

export { VERSION, EVENT_MAX_BYTES, MAX_DEVICES };
export { readEvent, eventIdOf, startState, applyEvent, replay };
export { verifyIssuer };
export { deviceOf, isFullAt, fullDevices, verifyPop };
export { signPop, createGenesis, createAdd, createRemove, createAdmin };
export { createRecovery, createRecover };
