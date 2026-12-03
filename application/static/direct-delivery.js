import { isDeviceId, isRandomId } from './ids.js';
import { isCounter } from './direct-watermarks.js';

const ENTITY = 'receipt';
const PREFIX = 'receipt:';
const CHAIN = 'wm:';
const TYPE = 'receipt';

const targetOf = (opId) => `${PREFIX}${opId}`;

const opOf = (target) => {
  const isTarget = typeof target === 'string' && target.startsWith(PREFIX);
  const opId = isTarget ? target.slice(PREFIX.length) : '';
  return isRandomId(opId) ? opId : null;
};

const chainTarget = (deviceId) => `${CHAIN}${deviceId}`;

const chainOf = (target) => {
  const isTarget = typeof target === 'string' && target.startsWith(CHAIN);
  const deviceId = isTarget ? target.slice(CHAIN.length) : '';
  return isDeviceId(deviceId) ? deviceId : null;
};

const deliveredName = (userId) => `d-${userId}`;

const readName = (userId) => `r-${userId}`;

const fieldsOf = (userId, isRead) => {
  const fields = { [deliveredName(userId)]: true };
  if (isRead) fields[readName(userId)] = true;
  return fields;
};

const isMark = (node) => node?.$lww?.value === true;

const isCount = (node) => isCounter(node?.$lww?.value);

const checkChain = ({ delta, header }, deviceId) => {
  if (deviceId === header.deviceId) return 'chain';
  const allowed = new Set([
    deliveredName(header.deviceId),
    readName(header.deviceId),
  ]);
  const names = Object.keys(delta.data);
  const isNames = names.length > 0 && names.every((name) => allowed.has(name));
  if (!isNames) return 'fields';
  return names.every((name) => isCount(delta.data[name])) || 'value';
};

const checkReceipt = (input) => {
  const { delta, header } = input;
  if (delta.entity !== ENTITY) return 'target';
  const deviceId = chainOf(delta.target);
  if (deviceId !== null) return checkChain(input, deviceId);
  if (opOf(delta.target) === null) return 'target';
  const allowed = new Set([
    deliveredName(header.userId),
    readName(header.userId),
  ]);
  const names = Object.keys(delta.data);
  const isNames = names.length > 0 && names.every((name) => allowed.has(name));
  if (!isNames) return 'fields';
  return names.every((name) => isMark(delta.data[name])) || 'value';
};

const validatorOf = (check) => async (input) => {
  if (input.header.type === TYPE) return checkReceipt(input);
  if (input.delta.entity === ENTITY) return 'reserved';
  return check(input);
};

const marksOf = (record, devices) => {
  let delivered = 0;
  let read = 0;
  for (const [name, value] of Object.entries(record ?? {})) {
    if (!isCounter(value)) continue;
    const deviceId = name.slice(2);
    if (!devices.has(deviceId)) continue;
    if (name.startsWith('d-')) delivered = Math.max(delivered, value);
    if (name.startsWith('r-')) read = Math.max(read, value);
  }
  return { delivered, read };
};

const stateOf = ({ entry, delivered, read }) => {
  if (read) return 'read';
  if (delivered) return 'delivered';
  if (entry === null) return 'sent';
  if (entry.state === 'quarantined') return 'refused';
  if (entry.state === 'applied') return 'delivered';
  return entry.state === 'relayed' ? 'relayed' : 'pending';
};

export {
  CHAIN,
  ENTITY,
  PREFIX,
  TYPE,
  targetOf,
  chainTarget,
  chainOf,
  marksOf,
  opOf,
  deliveredName,
  readName,
  fieldsOf,
  checkReceipt,
  validatorOf,
  stateOf,
};
