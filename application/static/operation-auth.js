import { fail, b64u, unb64u, isB64u, isPlainObject } from './canonical.js';
import { sign, verify } from './suite.js';
import { isDeviceId, isEventId } from './ids.js';
import { can } from './permissions.js';

const OPERATION_MAX_BYTES = 70000;
const PURPOSES = [
  'operation',
  'envelope',
  'archive',
  'conversation',
  'authorship',
  'leave-request',
];

const checkInput = (options) => {
  const { body, signature, deviceId, head, purpose } = options;
  if (!PURPOSES.includes(purpose)) fail('operation/purpose');
  if (!isPlainObject(body)) fail('operation/shape');
  if (!isB64u(signature, 64)) fail('operation/signature');
  if (!isDeviceId(deviceId) || !isEventId(head)) fail('operation/reference');
};

const checkBody = (body, userId, deviceId, head) => {
  const has = (name) => Object.hasOwn(body, name);
  if (has('userId') && body.userId !== userId) fail('operation/user');
  if (has('deviceId') && body.deviceId !== deviceId) fail('operation/device');
  const wrongHead = has('membershipHead') && body.membershipHead !== head;
  if (wrongHead) fail('operation/head');
};

const signOperation = async (signPrivate, body, purpose = 'operation') => {
  const bytes = await sign(signPrivate, purpose, body, OPERATION_MAX_BYTES);
  return b64u(bytes);
};

const verifyOperation = async (options) => {
  const { store, body, signature, deviceId, head } = options;
  const { purpose = 'operation', capability, scope } = options;
  const { allowRevoked = false } = options;
  checkInput({ body, signature, deviceId, head, purpose });
  const inspection = await store.inspect(head);
  const { relation, known, userId } = inspection;
  if (relation === 'unknown') fail('operation/unknown-head');
  if (relation === 'branch') fail('operation/branch');
  checkBody(body, userId, deviceId, head);
  const entry = known.devices.get(deviceId);
  if (entry === undefined) fail('operation/inactive');
  const key = unb64u(entry.descriptor.sign, 32);
  const bytes = unb64u(signature, 64);
  const isValid = await verify(key, purpose, body, bytes, OPERATION_MAX_BYTES);
  if (!isValid) fail('operation/signature');
  const needed = capability === undefined ? [] : [capability].flat();
  const isAllowed = needed.every((item) => can(known, deviceId, item, scope));
  if (!isAllowed) fail('operation/denied');
  const revokedAfter = !inspection.state.devices.has(deviceId);
  if (revokedAfter && !allowRevoked) fail('operation/revoked');
  const { conflict } = inspection;
  return {
    userId,
    deviceId,
    perms: entry.perms.slice(),
    state: known,
    head,
    currentHead: inspection.head,
    stale: relation === 'behind',
    revokedAfter,
    conflict: conflict === null ? null : conflict.kind,
  };
};

export { OPERATION_MAX_BYTES, signOperation, verifyOperation };
