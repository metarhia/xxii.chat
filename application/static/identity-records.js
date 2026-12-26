import {
  fail,
  b64u,
  unb64u,
  isB64u,
  canonical,
  parseCanonical,
  isUserText,
  isPlainObject,
  hasExactKeys,
} from './canonical.js';
import { isAgreementPublic, sign, verify } from './suite.js';
import { deviceIdOf } from './ids.js';

const VERSION = 1;
const DESCRIPTOR_MAX_BYTES = 512;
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

const BODY_KEYS = ['v', 'deviceId', 'sign', 'enc', 'name', 'kind'];
const DESCRIPTOR_KEYS = BODY_KEYS.concat('sig');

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

export { toRecord, bodyOf, describeDevice, deviceName };
export { signDescriptor, readDescriptor };
