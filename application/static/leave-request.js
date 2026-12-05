import { canonicalText, fail, parseCanonical } from './canonical.js';
import { isDeviceId, isEventId, isUserId } from './ids.js';
import { signOperation, verifyOperation } from './operation-auth.js';

const VERSION = 1;
const PURPOSE = 'leave-request';
const MAX_TEXT = 1024;
const NAMES = ['deviceId', 'membershipHead', 'sig', 'time', 'userId', 'v'];

const createLeave = async (options) => {
  const { userId, deviceId, head, signPrivate, time = Date.now() } = options;
  const body = { v: VERSION, userId, deviceId, membershipHead: head, time };
  const sig = await signOperation(signPrivate, body, PURPOSE);
  return canonicalText({ ...body, sig });
};

const readLeave = async (options) => {
  const { text, store } = options;
  if (typeof text !== 'string' || text.length > MAX_TEXT) fail('leave/shape');
  const value = parseCanonical(text);
  if (Object.keys(value).sort().join() !== NAMES.join()) fail('leave/shape');
  const { sig, ...body } = value;
  const isShape =
    value.v === VERSION &&
    isUserId(value.userId) &&
    isDeviceId(value.deviceId) &&
    isEventId(value.membershipHead) &&
    Number.isSafeInteger(value.time);
  if (!isShape) fail('leave/shape');
  const found = await verifyOperation({
    store,
    body,
    signature: sig,
    deviceId: value.deviceId,
    head: value.membershipHead,
    purpose: PURPOSE,
    allowRevoked: true,
  });
  if (found.userId !== value.userId) fail('leave/user');
  return { deviceId: value.deviceId, userId: value.userId, time: value.time };
};

export { VERSION, PURPOSE, createLeave, readLeave };
