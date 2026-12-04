import {
  fail,
  b64u,
  unb64u,
  isB64u,
  isHex,
  canonical,
  canonicalText,
  parseCanonical,
  isPlainObject,
  hasExactKeys,
} from './canonical.js';
import { sign, verify, isSmallOrder } from './suite.js';
import {
  challengeEnc,
  readDescriptor,
  readGenesis,
} from './identity-records.js';
import {
  isDeviceId,
  isEventId,
  isUserId,
  isRandomId,
  randomId,
  eventIdOf,
} from './ids.js';
import { checkPerms, reducesRead } from './permissions.js';

const VERSION = 1;
const EVENT_MAX_BYTES = 4096;
const MAX_DEVICES = 32;
const MAX_EVENTS = 16384;
const RECOVERY_ISSUER = 'recovery';
const REASONS = ['lost', 'compromised', 'retired', 'other'];
const HISTORIES = ['full', 'none'];
const SCOPE = /^[A-Za-z0-9:_./-]{1,128}$/;
const DIRECT_SCOPE = /^direct:[0-9a-f]{64}_[0-9a-f]{64}$/;

const EVENT_BODY_KEYS = [
  'v',
  'userId',
  'gen',
  'seq',
  'prev',
  'issuer',
  'action',
  'time',
  'payload',
];

const PAYLOAD_KEYS = new Map([
  ['admit', ['admission', 'device', 'perms', 'history', 'pop']],
  ['revoke', ['device', 'epoch', 'reason']],
  ['permissions', ['device', 'perms']],
  ['transfer-admin', ['transfer', 'to', 'accept']],
  ['rotate-recovery', ['recovery', 'serial']],
  ['checkpoint', ['scope', 'epoch', 'count', 'root']],
  [
    'recover',
    ['based', 'serial', 'device', 'perms', 'pop', 'epoch', 'keep', 'recovery'],
  ],
]);

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

const toRecord = (input) => {
  const isBytes = typeof input === 'string' || input instanceof Uint8Array;
  if (isBytes) return parseCanonical(input, EVENT_MAX_BYTES);
  canonical(input, EVENT_MAX_BYTES);
  return input;
};

const bodyOf = (record) => {
  const body = {};
  for (const name in record) {
    if (name !== 'sig') body[name] = record[name];
  }
  return body;
};

const checkKey = (key, label) => {
  if (!isB64u(key, 32)) fail(`${label}/key`);
  if (isSmallOrder(unb64u(key))) fail(`${label}/small-order`);
};

const checkCredential = (recovery) => {
  if (recovery === null) return;
  if (!hasExactKeys(recovery, ['sign', 'enc'])) fail('payload/recovery');
  checkKey(recovery.sign, 'payload/recovery-sign');
  if (recovery.enc !== null) checkKey(recovery.enc, 'payload/recovery-enc');
};

const checkDeviceIds = (list, code) => {
  if (!Array.isArray(list) || list.length > MAX_DEVICES) fail(code);
  const isShape = list.every((id, i) => {
    if (!isDeviceId(id)) return false;
    return i === 0 || list[i - 1] < id;
  });
  if (!isShape) fail(code);
};

const checkAdmit = (p) => {
  if (!isRandomId(p.admission)) fail('admit/admission');
  checkPerms(p.perms, 'admit/perms');
  if (!HISTORIES.includes(p.history)) fail('admit/history');
  if (!isB64u(p.pop, 64)) fail('admit/pop');
};

const checkRevoke = (p) => {
  if (!isDeviceId(p.device)) fail('revoke/device');
  if (!isCount(p.epoch)) fail('revoke/epoch');
  if (!REASONS.includes(p.reason)) fail('revoke/reason');
};

const checkPermissions = (p) => {
  if (!isDeviceId(p.device)) fail('permissions/device');
  checkPerms(p.perms, 'permissions/perms');
  const hasEpoch = Object.hasOwn(p, 'epoch');
  if (hasEpoch && !isCount(p.epoch)) fail('permissions/epoch');
};

const checkTransfer = (p) => {
  if (!isRandomId(p.transfer)) fail('transfer/id');
  if (!isDeviceId(p.to)) fail('transfer/to');
  if (!isB64u(p.accept, 64)) fail('transfer/accept');
};

const checkRotate = (p) => {
  checkCredential(p.recovery);
  if (!isCount(p.serial)) fail('rotate/serial');
};

const checkCheckpoint = (p) => {
  if (
    typeof p.scope !== 'string' ||
    !(SCOPE.test(p.scope) || DIRECT_SCOPE.test(p.scope))
  ) {
    fail('checkpoint/scope');
  }
  if (!isCount(p.epoch) || !isCount(p.count)) fail('checkpoint/number');
  if (!isHex(p.root, 32)) fail('checkpoint/root');
};

const checkRecover = (p) => {
  if (!isEventId(p.based)) fail('recover/based');
  if (!isCount(p.serial) || !isCount(p.epoch)) fail('recover/number');
  checkPerms(p.perms, 'recover/perms');
  if (!isB64u(p.pop, 64)) fail('recover/pop');
  checkDeviceIds(p.keep, 'recover/keep');
  checkCredential(p.recovery);
};

const CHECKS = new Map([
  ['admit', checkAdmit],
  ['revoke', checkRevoke],
  ['permissions', checkPermissions],
  ['transfer-admin', checkTransfer],
  ['rotate-recovery', checkRotate],
  ['checkpoint', checkCheckpoint],
  ['recover', checkRecover],
]);

const checkEnvelope = (record) => {
  if (!isPlainObject(record)) fail('event/shape');
  if (!hasExactKeys(record, EVENT_BODY_KEYS.concat('sig'))) {
    fail('event/fields');
  }
  if (record.v !== VERSION) fail('event/version');
  if (!isUserId(record.userId)) fail('event/user');
  if (!isCount(record.gen) || !isCount(record.seq)) fail('event/number');
  if (record.seq < 1 || record.seq > MAX_EVENTS) fail('event/seq');
  if (!isHex(record.prev, 32)) fail('event/prev');
  const isIssuer = isDeviceId(record.issuer) || record.issuer === 'recovery';
  if (!isIssuer) fail('event/issuer');
  if (!PAYLOAD_KEYS.has(record.action)) fail('event/action');
  if (!isCount(record.time)) fail('event/time');
  if (!isB64u(record.sig, 64)) fail('event/signature');
};

const readEvent = async (input) => {
  const record = toRecord(input);
  checkEnvelope(record);
  const names = PAYLOAD_KEYS.get(record.action).slice();
  const isOptional = record.action === 'permissions';
  if (isOptional && isPlainObject(record.payload)) {
    if (Object.hasOwn(record.payload, 'epoch')) names.push('epoch');
  }
  if (!hasExactKeys(record.payload, names)) fail('event/payload');
  CHECKS.get(record.action)(record.payload);
  const isRecover = record.action === 'recover';
  if (isRecover !== (record.issuer === RECOVERY_ISSUER)) fail('event/issuer');
  const body = bodyOf(record);
  const eventId = await eventIdOf(body);
  return { record, body, eventId };
};

const copyState = (state) => ({ ...state });

const checkChain = (state, record) => {
  if (record.userId !== state.userId) fail('event/user');
  if (record.prev !== state.head) fail('event/prev');
  if (record.seq !== state.seq + 1) fail('event/seq');
  const isRecover = record.action === 'recover';
  if (isRecover && record.gen <= state.gen) fail('event/gen');
  if (!isRecover && record.gen !== state.gen) fail('event/gen');
};

const issuerKey = (state, record) => {
  if (record.issuer === RECOVERY_ISSUER) {
    if (state.recovery === null) fail('recover/unregistered');
    return unb64u(state.recovery.sign);
  }
  if (record.issuer !== state.admin) fail('event/issuer');
  return unb64u(state.devices.get(state.admin).descriptor.sign);
};

const isKnownDevice = (state, deviceId) =>
  state.devices.has(deviceId) || state.revoked.has(deviceId);

const admitPopBody = (position, admission, deviceId) => ({
  userId: position.userId,
  admission,
  deviceId,
  gen: position.gen,
  seq: position.seq,
  prev: position.prev,
});

const recoverPopBody = (position, deviceId, serial, epoch) => ({
  userId: position.userId,
  deviceId,
  gen: position.gen,
  seq: position.seq,
  prev: position.prev,
  serial,
  epoch,
});

const acceptBody = (position, transfer, from, to) => ({
  userId: position.userId,
  gen: position.gen,
  seq: position.seq,
  prev: position.prev,
  transfer,
  from,
  to,
});

const verifyPop = async (code, purpose, body, signature, key) => {
  const isValid = await verify(key, purpose, body, signature, 1024);
  if (!isValid) fail(code);
};

const positionOf = (state, gen = state.gen) => ({
  userId: state.userId,
  gen,
  seq: state.seq + 1,
  prev: state.head,
});

const entryOf = (descriptor, perms, seq, extra) => ({
  deviceId: descriptor.deviceId,
  descriptor,
  perms,
  since: seq,
  ...extra,
});

const applyAdmit = async (state, record) => {
  const p = record.payload;
  if (state.usedAdmissions.has(p.admission)) fail('admit/replayed');
  if (state.devices.size >= MAX_DEVICES) fail('admit/limit');
  const device = await readDescriptor(p.device);
  const { deviceId } = device;
  if (isKnownDevice(state, deviceId)) fail('admit/known-device');
  const body = admitPopBody(record, p.admission, deviceId);
  const key = unb64u(device.body.sign);
  await verifyPop('admit/pop', 'admit-pop', body, unb64u(p.pop), key);
  const extra = { admission: p.admission, history: p.history };
  const entry = entryOf(device.body, p.perms, record.seq, extra);
  const next = copyState(state);
  next.devices = new Map(state.devices).set(deviceId, entry);
  next.usedAdmissions = new Set(state.usedAdmissions).add(p.admission);
  return next;
};

const applyRevoke = (state, record) => {
  const p = record.payload;
  if (!state.devices.has(p.device)) fail('revoke/unknown');
  if (p.device === state.admin) fail('revoke/admin');
  if (state.devices.size < 2) fail('revoke/last');
  if (p.epoch !== state.epoch + 1) fail('revoke/epoch');
  const next = copyState(state);
  next.devices = new Map(state.devices);
  next.devices.delete(p.device);
  next.revoked = new Set(state.revoked).add(p.device);
  next.epoch = p.epoch;
  return next;
};

const applyPermissions = (state, record) => {
  const p = record.payload;
  const entry = state.devices.get(p.device);
  if (entry === undefined) fail('permissions/unknown');
  const isSame = entry.perms.join() === p.perms.join();
  if (isSame) fail('permissions/unchanged');
  const isReduced = reducesRead(entry.perms, p.perms);
  if (Object.hasOwn(p, 'epoch') !== isReduced) fail('permissions/epoch');
  if (isReduced && p.epoch !== state.epoch + 1) fail('permissions/epoch');
  const next = copyState(state);
  next.devices = new Map(state.devices);
  next.devices.set(p.device, { ...entry, perms: p.perms });
  if (isReduced) next.epoch = p.epoch;
  return next;
};

const applyTransfer = async (state, record) => {
  const p = record.payload;
  if (state.usedTransfers.has(p.transfer)) fail('transfer/replayed');
  const target = state.devices.get(p.to);
  if (target === undefined) fail('transfer/inactive');
  if (p.to === record.issuer) fail('transfer/self');
  const body = acceptBody(record, p.transfer, record.issuer, p.to);
  const key = unb64u(target.descriptor.sign);
  await verifyPop('transfer/pop', 'accept-admin', body, unb64u(p.accept), key);
  const next = copyState(state);
  next.admin = p.to;
  next.usedTransfers = new Set(state.usedTransfers).add(p.transfer);
  return next;
};

const applyRotate = (state, record) => {
  const p = record.payload;
  if (p.serial !== state.recoverySerial + 1) fail('rotate/serial');
  const next = copyState(state);
  const { recovery } = p;
  next.recovery = recovery === null ? null : { ...recovery, serial: p.serial };
  next.recoverySerial = p.serial;
  return next;
};

const applyCheckpoint = (state, record) => {
  if (record.payload.epoch > state.epoch) fail('checkpoint/epoch');
  return copyState(state);
};

const applyRecover = async (state, record) => {
  const p = record.payload;
  if (p.based !== record.prev) fail('recover/based');
  if (state.recovery === null) fail('recover/unregistered');
  if (p.serial !== state.recovery.serial) fail('recover/stale');
  if (p.epoch <= state.epoch) fail('recover/epoch');
  const hasKept = p.keep.every((id) => state.devices.has(id));
  if (!hasKept) fail('recover/keep');
  if (p.keep.length + 1 > MAX_DEVICES) fail('recover/limit');
  const device = await readDescriptor(p.device);
  const { deviceId } = device;
  if (isKnownDevice(state, deviceId)) fail('recover/known-device');
  const body = recoverPopBody(record, deviceId, p.serial, p.epoch);
  const key = unb64u(device.body.sign);
  await verifyPop('recover/pop', 'recover-pop', body, unb64u(p.pop), key);
  const devices = new Map();
  const revoked = new Set(state.revoked);
  for (const [id, entry] of state.devices) {
    if (p.keep.includes(id)) devices.set(id, entry);
    else revoked.add(id);
  }
  devices.set(deviceId, entryOf(device.body, p.perms, record.seq, {}));
  const next = copyState(state);
  const serial = state.recoverySerial + 1;
  next.gen = record.gen;
  next.admin = deviceId;
  next.devices = devices;
  next.revoked = revoked;
  next.epoch = p.epoch;
  next.recoverySerial = serial;
  next.recovery = p.recovery === null ? null : { ...p.recovery, serial };
  return next;
};

const HANDLERS = new Map([
  ['admit', applyAdmit],
  ['revoke', applyRevoke],
  ['permissions', applyPermissions],
  ['transfer-admin', applyTransfer],
  ['rotate-recovery', applyRotate],
  ['checkpoint', applyCheckpoint],
  ['recover', applyRecover],
]);

const applyEvent = async (state, input) => {
  const { record, body, eventId } = await readEvent(input);
  checkChain(state, record);
  const key = issuerKey(state, record);
  const signature = unb64u(record.sig);
  const isValid = await verify(key, 'event', body, signature, EVENT_MAX_BYTES);
  if (!isValid) fail('event/signature');
  const next = await HANDLERS.get(record.action)(state, record);
  next.seq = record.seq;
  next.head = eventId;
  return { state: next, record, eventId };
};

const readStart = async (genesis) => {
  const read = await readGenesis(genesis);
  const state = { ...read.state, recoverySerial: 0 };
  return { ...read, state };
};

const replay = async (genesis, events) => {
  const read = await readStart(genesis);
  if (events.length > MAX_EVENTS) fail('replay/limit');
  let state = read.state;
  const ids = [];
  for (const input of events) {
    const applied = await applyEvent(state, input);
    state = applied.state;
    ids.push(applied.eventId);
  }
  return { state, ids, userId: read.userId };
};

const createEvent = async (options) => {
  const { state, issuer, signPrivate, action, payload, time } = options;
  const gen = options.gen === undefined ? state.gen : options.gen;
  const position = positionOf(state, gen);
  const body = {
    v: VERSION,
    userId: state.userId,
    gen,
    seq: position.seq,
    prev: position.prev,
    issuer,
    action,
    time: time === undefined ? Date.now() : time,
    payload,
  };
  const signature = await sign(signPrivate, 'event', body, EVENT_MAX_BYTES);
  const text = canonicalText({ ...body, sig: b64u(signature) });
  const applied = await applyEvent(state, text);
  return { text, ...applied };
};

const verifyEnc = async (device, binding, answer) => {
  const challenge = await challengeEnc(unb64u(device.enc), binding);
  const secret = await answer(challenge, binding).catch(() => null);
  const isSame =
    secret !== null &&
    secret.length === 32 &&
    secret.every((b, i) => b === challenge.secret[i]);
  if (!isSame) fail('descriptor/enc-possession');
};

const admitBinding = (position, admission, deviceId) =>
  canonical(admitPopBody(position, admission, deviceId), 1024);

const createAdmit = async (options) => {
  const { state, issuer, signPrivate, device, perms, history } = options;
  const { pop, answerEnc, admission = randomId(), time } = options;
  if (typeof answerEnc !== 'function') fail('admit/enc-possession');
  const checked = await readDescriptor(device);
  const position = positionOf(state);
  const binding = admitBinding(position, admission, checked.deviceId);
  await verifyEnc(checked.body, binding, answerEnc);
  const payload = { admission, device, perms, history, pop };
  const action = 'admit';
  return createEvent({ state, issuer, signPrivate, action, payload, time });
};

const createRevoke = (options) => {
  const { state, device, reason, ...rest } = options;
  const payload = { device, epoch: state.epoch + 1, reason };
  return createEvent({ ...rest, state, action: 'revoke', payload });
};

const createPermissions = (options) => {
  const { state, device, perms, ...rest } = options;
  const entry = state.devices.get(device);
  const payload = { device, perms };
  const isReduced = entry !== undefined && reducesRead(entry.perms, perms);
  if (isReduced) payload.epoch = state.epoch + 1;
  return createEvent({ ...rest, state, action: 'permissions', payload });
};

const createTransfer = (options) => {
  const { state, transfer, to, accept, ...rest } = options;
  const payload = { transfer, to, accept };
  return createEvent({ ...rest, state, action: 'transfer-admin', payload });
};

const createRotateRecovery = (options) => {
  const { state, recovery, ...rest } = options;
  const serial = state.recoverySerial + 1;
  const payload = { recovery, serial };
  return createEvent({ ...rest, state, action: 'rotate-recovery', payload });
};

const createCheckpoint = (options) => {
  const { state, scope, epoch, count, root, ...rest } = options;
  const payload = { scope, epoch, count, root };
  return createEvent({ ...rest, state, action: 'checkpoint', payload });
};

const signAdmitPop = async (signPrivate, state, admission, deviceId) => {
  const body = admitPopBody(positionOf(state), admission, deviceId);
  return b64u(await sign(signPrivate, 'admit-pop', body, 1024));
};

const signAccept = async (signPrivate, offer) => {
  const body = acceptBody(offer, offer.transfer, offer.from, offer.to);
  return b64u(await sign(signPrivate, 'accept-admin', body, 1024));
};

const offerTransfer = (state, to, transfer = randomId()) => {
  if (!state.devices.has(to)) fail('transfer/inactive');
  const position = positionOf(state);
  return { ...position, transfer, from: state.admin, to };
};

const checkOffer = (state, offer, deviceId) => {
  const keys = ['userId', 'gen', 'seq', 'prev', 'transfer', 'from', 'to'];
  if (!hasExactKeys(offer, keys)) fail('transfer/offer');
  const position = positionOf(state);
  const isPosition =
    offer.userId === position.userId &&
    offer.gen === position.gen &&
    offer.seq === position.seq &&
    offer.prev === position.prev;
  if (!isPosition) fail('transfer/position');
  if (offer.from !== state.admin) fail('transfer/from');
  if (offer.to !== deviceId || !state.devices.has(deviceId)) {
    fail('transfer/to');
  }
  if (!isRandomId(offer.transfer)) fail('transfer/id');
  if (state.usedTransfers.has(offer.transfer)) fail('transfer/replayed');
};

const stateSummary = (state) => ({
  userId: state.userId,
  gen: state.gen,
  seq: state.seq,
  head: state.head,
  admin: state.admin,
  epoch: state.epoch,
  recoverySerial: state.recoverySerial,
  devices: [...state.devices.keys()].sort(),
  revoked: [...state.revoked].sort(),
});

export {
  VERSION,
  EVENT_MAX_BYTES,
  MAX_DEVICES,
  MAX_EVENTS,
  RECOVERY_ISSUER,
  readEvent,
  applyEvent,
  replay,
  createEvent,
  createAdmit,
  createRevoke,
  createPermissions,
  createTransfer,
  createRotateRecovery,
  createCheckpoint,
  positionOf,
  admitPopBody,
  recoverPopBody,
  acceptBody,
  signAdmitPop,
  signAccept,
  offerTransfer,
  checkOffer,
  verifyEnc,
  readStart,
  admitBinding,
  stateSummary,
};
