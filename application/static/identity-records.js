import {
  fail,
  concat,
  b64u,
  unb64u,
  isB64u,
  canonical,
  canonicalText,
  parseCanonical,
  prefix,
  isUserText,
  isPlainObject,
  hasExactKeys,
} from './canonical.js';
import { SUITE, randomBytes, sign, verify } from './suite.js';
import { isSmallOrder, isAgreementPublic } from './suite.js';
import { sealBase, openBase } from './hpke.js';
import { deviceIdOf, userIdOf } from './ids.js';

const VERSION = 1;
const DESCRIPTOR_MAX_BYTES = 512;
const GENESIS_MAX_BYTES = 1024;
const NAME_MAX_BYTES = 64;
const NAME_MAX_POINTS = 32;
const ACCOUNT_KINDS = ['full', 'storage'];
const BROWSERS = [
  ['Edge', /\bEdg(?:e|A|iOS)?\//],
  ['Opera', /\b(?:OPR|OPT)\//],
  ['Samsung Internet', /\bSamsungBrowser\//],
  ['Firefox', /\b(?:Firefox|FxiOS)\//],
  ['Chrome', /\b(?:Chrome|CriOS)\//],
  ['Safari', /\bVersion\/[\d.]+ .*\bSafari\//],
];
const SYSTEMS = [
  ['Android', /\bAndroid\b/],
  ['iOS', /\b(?:iPhone|iPad|iPod)\b/],
  ['ChromeOS', /\bCrOS\b/],
  ['Windows', /\bWindows\b/],
  ['macOS', /\bMacintosh\b/],
  ['Linux', /\bLinux\b/],
];
const OLD_KINDS = ['desktop', 'mobile', 'tablet', 'server'];
const DEVICE_KINDS = [...ACCOUNT_KINDS, ...OLD_KINDS];

const INTERACTIVE_PERMS = [
  'read-direct',
  'read-personal',
  'receive-call',
  'relay',
  'send-message',
  'store-ciphertext',
  'write-personal',
];

const BODY_KEYS = ['v', 'deviceId', 'sign', 'enc', 'name', 'kind'];
const DESCRIPTOR_KEYS = BODY_KEYS.concat('sig');
const GENESIS_BODY_KEYS = [
  'v',
  'suite',
  'created',
  'device',
  'recovery',
  'nonce',
];
const GENESIS_KEYS = GENESIS_BODY_KEYS.concat('sig');
const RECOVERY_KEYS = ['sign', 'enc', 'serial'];

const toRecord = (input, maxBytes) => {
  const isBytes = typeof input === 'string' || input instanceof Uint8Array;
  if (isBytes) return parseCanonical(input, maxBytes);
  canonical(input, maxBytes);
  return input;
};

const checkShape = (record, keys, label) => {
  if (!isPlainObject(record)) fail(`${label}/shape`);
  if (record.v !== VERSION) fail(`${label}/version`);
  if (!hasExactKeys(record, keys)) fail(`${label}/fields`);
};

const checkPublicKey = (text, label) => {
  if (!isB64u(text, 32)) fail(`${label}/key`);
  if (isSmallOrder(unb64u(text))) fail(`${label}/small-order`);
};

const checkAgreementKey = (text, label) => {
  if (!isB64u(text, 32)) fail(`${label}/key`);
  if (!isAgreementPublic(unb64u(text))) fail(`${label}/small-order`);
};

const checkDescriptorBody = async (body, keys, label) => {
  checkShape(body, keys, label);
  if (!isB64u(body.sign, 32)) fail(`${label}/sign`);
  checkAgreementKey(body.enc, `${label}/enc`);
  const isName = isUserText(body.name, NAME_MAX_BYTES, NAME_MAX_POINTS);
  if (!isName) fail(`${label}/name`);
  if (!DEVICE_KINDS.includes(body.kind)) fail(`${label}/kind`);
  const expected = await deviceIdOf(unb64u(body.sign));
  if (body.deviceId !== expected) fail(`${label}/device-id`);
};

const bodyOf = (record) => {
  const body = {};
  for (const name in record) {
    if (name !== 'sig') body[name] = record[name];
  }
  return body;
};

const describeDevice = async ({ signPublic, encPublic, name, kind }) => {
  const deviceId = await deviceIdOf(signPublic);
  const sign = b64u(signPublic);
  const enc = b64u(encPublic);
  const body = { v: VERSION, deviceId, sign, enc, name, kind };
  await checkDescriptorBody(body, BODY_KEYS, 'descriptor');
  return body;
};

const signDescriptor = async (body, signPrivate) => {
  const signature = await sign(
    signPrivate,
    'device',
    body,
    DESCRIPTOR_MAX_BYTES,
  );
  return { ...body, sig: b64u(signature) };
};

const readDescriptor = async (input) => {
  const record = toRecord(input, DESCRIPTOR_MAX_BYTES);
  await checkDescriptorBody(record, DESCRIPTOR_KEYS, 'descriptor');
  const body = bodyOf(record);
  const key = unb64u(record.sign);
  const signature = unb64u(record.sig, 64);
  const isValid = await verify(
    key,
    'device',
    body,
    signature,
    DESCRIPTOR_MAX_BYTES,
  );
  if (!isValid) fail('descriptor/signature');
  return { record, body, deviceId: record.deviceId };
};

const checkRecovery = (recovery) => {
  if (recovery === null) return;
  const hasKeys = hasExactKeys(recovery, RECOVERY_KEYS);
  if (!hasKeys) fail('genesis/recovery');
  checkPublicKey(recovery.sign, 'genesis/recovery-sign');
  const hasEnc = recovery.enc !== null;
  if (hasEnc) checkAgreementKey(recovery.enc, 'genesis/recovery-enc');
  if (recovery.serial !== 0) fail('genesis/recovery-serial');
};

const checkGenesisBody = async (body, keys) => {
  checkShape(body, keys, 'genesis');
  if (body.suite !== SUITE) fail('genesis/suite');
  if (!Number.isSafeInteger(body.created)) fail('genesis/created');
  if (!isB64u(body.nonce, 16)) fail('genesis/nonce');
  checkRecovery(body.recovery);
  await checkDescriptorBody(body.device, BODY_KEYS, 'genesis/device');
};

const initialState = (userId, body) => {
  const deviceId = body.device.deviceId;
  const entry = {
    deviceId,
    descriptor: body.device,
    perms: INTERACTIVE_PERMS.slice(),
    since: 0,
  };
  return {
    userId,
    gen: 0,
    seq: 0,
    head: userId,
    admin: deviceId,
    devices: new Map([[deviceId, entry]]),
    revoked: new Set(),
    recovery: body.recovery,
    epoch: 0,
    usedAdmissions: new Set(),
    usedTransfers: new Set(),
  };
};

const recoveryField = (recovery) => {
  if (recovery === null) return null;
  const enc = recovery.enc === null ? null : b64u(recovery.enc);
  return { sign: b64u(recovery.sign), enc, serial: 0 };
};

const readGenesis = async (input) => {
  const record = toRecord(input, GENESIS_MAX_BYTES);
  await checkGenesisBody(record, GENESIS_KEYS);
  if (!isB64u(record.sig, 64)) fail('genesis/signature');
  const body = bodyOf(record);
  const key = unb64u(record.device.sign);
  const signature = unb64u(record.sig, 64);
  const isValid = await verify(
    key,
    'genesis',
    body,
    signature,
    GENESIS_MAX_BYTES,
  );
  if (!isValid) fail('genesis/signature');
  const userId = await userIdOf(body);
  const state = initialState(userId, body);
  return { record, body, userId, device: body.device, state };
};

const createGenesis = async (options) => {
  const { device, signPrivate, recovery = null } = options;
  const { created = Date.now(), nonce = randomBytes(16) } = options;
  const suite = SUITE;
  const body = {
    v: VERSION,
    suite,
    created,
    device,
    recovery: recoveryField(recovery),
    nonce: b64u(nonce),
  };
  await checkGenesisBody(body, GENESIS_BODY_KEYS);
  const signature = await sign(signPrivate, 'genesis', body, GENESIS_MAX_BYTES);
  const text = canonicalText({ ...body, sig: b64u(signature) });
  const verified = await readGenesis(text);
  return { text, record: verified.record, userId: verified.userId };
};

const encBinding = (binding) => concat(prefix('pair-enc-pop'), binding);

const challengeEnc = async (encPublic, binding) => {
  const secret = randomBytes(32);
  const info = encBinding(binding);
  const sealed = await sealBase(encPublic, info, new Uint8Array(0), secret);
  return { secret, enc: sealed.enc, ct: sealed.ct };
};

const answerEnc = (encKeys, binding, challenge) => {
  const info = encBinding(binding);
  const aad = new Uint8Array(0);
  return openBase(challenge.enc, encKeys, info, aad, challenge.ct);
};

const proveEncPossession = async (encKeys) => {
  const binding = randomBytes(16);
  const challenge = await challengeEnc(encKeys.publicKey, binding);
  const answer = await answerEnc(encKeys, binding, challenge);
  const isSame =
    answer.length === 32 && answer.every((b, i) => b === challenge.secret[i]);
  if (!isSame) fail('descriptor/enc-possession');
};

export { INTERACTIVE_PERMS, toRecord };
// A neutral name every reader of the account list may see; the person's
// own label of a device stays in the personal list
const deviceName = (userAgent = '') => {
  const foundIn = (list) =>
    list.find((item) => item[1].test(userAgent))?.[0] ?? '';
  const browser = foundIn(BROWSERS) || 'Browser';
  const system = foundIn(SYSTEMS);
  const name = system === '' ? browser : `${browser} on ${system}`;
  return Array.from(name).slice(0, NAME_MAX_POINTS).join('');
};

export { bodyOf, describeDevice, deviceName };
export { signDescriptor, readDescriptor, createGenesis, readGenesis };
export { challengeEnc, answerEnc, proveEncPossession };
