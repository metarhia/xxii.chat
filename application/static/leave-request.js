import { b64u, canonicalText, fail, parseCanonical } from './canonical.js';
import { unb64u } from './canonical.js';
import { sign, verify } from './suite.js';
import { isDeviceId, isUserId } from './ids.js';
import { deviceOf } from './account-list.js';

const VERSION = 2;
const PURPOSE = 'leave-request';
const MAX_TEXT = 1024;
const NAMES = ['deviceId', 'sig', 'time', 'userId', 'v'];

const createLeave = async (options) => {
  const { userId, deviceId, signPrivate, time = Date.now() } = options;
  const body = { v: VERSION, userId, deviceId, time };
  const signature = await sign(signPrivate, PURPOSE, body, MAX_TEXT);
  return canonicalText({ ...body, sig: b64u(signature) });
};

const signatureOf = (sig) => {
  try {
    return unb64u(sig, 64);
  } catch {
    return fail('leave/shape');
  }
};

const readLeave = async (options) => {
  const { text, state } = options;
  if (typeof text !== 'string' || text.length > MAX_TEXT) fail('leave/shape');
  const value = parseCanonical(text);
  if (Object.keys(value).sort().join() !== NAMES.join()) fail('leave/shape');
  const { sig, ...body } = value;
  const isShape =
    value.v === VERSION &&
    isUserId(value.userId) &&
    isDeviceId(value.deviceId) &&
    Number.isSafeInteger(value.time) &&
    typeof sig === 'string';
  if (!isShape) fail('leave/shape');
  if (value.userId !== state.userId) fail('leave/user');
  const device = deviceOf(state, value.deviceId);
  if (device === null || device.removed !== 0) fail('leave/device');
  const key = unb64u(device.sign);
  const signature = signatureOf(sig);
  const isValid = await verify(key, PURPOSE, body, signature, MAX_TEXT);
  if (!isValid) fail('leave/signature');
  return { deviceId: value.deviceId, userId: value.userId, time: value.time };
};

export { createLeave, readLeave };
