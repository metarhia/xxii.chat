import { fail } from './canonical.js';
import { INTERACTIVE_PERMS } from './identity-records.js';
import { isConversationId, isUserId, peersOf } from './ids.js';

const PERMS = [
  'read-direct',
  'read-personal',
  'receive-call',
  'relay',
  'send-message',
  'store-ciphertext',
  'write-personal',
];

const READ_PERMS = ['read-direct', 'read-personal'];

const PRESETS = new Map([
  ['interactive', INTERACTIVE_PERMS],
  ['storage', ['store-ciphertext']],
  ['relay', ['relay']],
  ['administrator', []],
]);

const isPerms = (perms) => {
  if (!Array.isArray(perms) || perms.length > PERMS.length) return false;
  const isKnown = perms.every((perm) => PERMS.includes(perm));
  if (!isKnown) return false;
  return perms.every((perm, i) => i === 0 || perms[i - 1] < perm);
};

const checkPerms = (perms, code = 'perms/shape') => {
  if (!isPerms(perms)) fail(code);
  return perms;
};

const normalizePerms = (perms) => {
  const unique = [...new Set(perms)].sort();
  return checkPerms(unique, 'perms/unknown');
};

const presetPerms = (name) => {
  const perms = PRESETS.get(name);
  if (perms === undefined) fail('perms/preset');
  return perms.slice();
};

const presetOf = (perms) => {
  for (const [name, expected] of PRESETS) {
    if (name === 'administrator') continue;
    const isSame = expected.length === perms.length;
    if (isSame && expected.every((perm, i) => perm === perms[i])) return name;
  }
  return 'custom';
};

const reducesRead = (before, after) =>
  READ_PERMS.some((perm) => before.includes(perm) && !after.includes(perm));

const isScopeOwner = (state, scope) => {
  if (scope.class !== 'direct') return scope.userId === state.userId;
  if (!isConversationId(scope.conversation)) return false;
  const { low, high } = peersOf(scope.conversation);
  return low === state.userId || high === state.userId;
};

const isScopeShape = (scope) => {
  if (scope === undefined || scope === null) return false;
  const isOwned = scope.class === 'personal' || scope.class === 'files';
  if (isOwned) return isUserId(scope.userId);
  return scope.class === 'direct';
};

const CAPABILITIES = new Map([
  ['read-personal', { perm: 'read-personal', class: 'personal' }],
  ['write-personal', { perm: 'write-personal', class: 'personal' }],
  ['read-direct', { perm: 'read-direct', class: 'direct' }],
  ['send-message', { perm: 'send-message', class: 'direct' }],
  ['read-files', { perm: 'read-personal', class: 'files' }],
  ['write-files', { perm: 'write-personal', class: 'files' }],
  ['receive-key-personal', { perm: 'read-personal', class: 'personal' }],
  ['receive-key-direct', { perm: 'read-direct', class: 'direct' }],
  ['receive-call', { perm: 'receive-call', class: null }],
  ['store-ciphertext', { perm: 'store-ciphertext', class: null }],
  ['relay', { perm: 'relay', class: null }],
]);

const entryOf = (state, deviceId) => state.devices.get(deviceId);

const isAdmin = (state, deviceId) =>
  state.admin === deviceId && state.devices.has(deviceId);

const can = (state, deviceId, capability, scope) => {
  const entry = entryOf(state, deviceId);
  if (entry === undefined) return false;
  const rule = CAPABILITIES.get(capability);
  if (rule === undefined) return false;
  if (!entry.perms.includes(rule.perm)) return false;
  if (rule.class === null) return true;
  if (!isScopeShape(scope) || scope.class !== rule.class) return false;
  return isScopeOwner(state, scope);
};

const canAdminister = (state, deviceId, mutable = true) =>
  mutable && isAdmin(state, deviceId);

const assertCan = (state, deviceId, capability, scope) => {
  if (!can(state, deviceId, capability, scope)) fail('permission/denied');
};

const FILE_RULES = {
  personal: { read: 'read-personal', write: 'write-personal' },
  files: { read: 'read-personal', write: 'write-personal' },
  direct: { read: 'read-direct', write: 'send-message' },
};

const canFiles = (state, deviceId, scope, mode) => {
  const entry = entryOf(state, deviceId);
  const rule = FILE_RULES[scope?.class];
  if (entry === undefined || rule === undefined) return false;
  if (!isScopeShape(scope) || !isScopeOwner(state, scope)) return false;
  const perm = mode === 'store' ? 'store-ciphertext' : rule[mode];
  return perm !== undefined && entry.perms.includes(perm);
};

const mayReceiveKeys = (state, deviceId, scope) => {
  const capability = `receive-key-${scope?.class}`;
  return can(state, deviceId, capability, scope);
};

const mayDecrypt = (state, deviceId, scope, hasKey) =>
  hasKey === true && mayReceiveKeys(state, deviceId, scope);

const capabilitiesOf = (state, deviceId) => {
  const entry = entryOf(state, deviceId);
  const perms = entry === undefined ? [] : entry.perms;
  return {
    active: entry !== undefined,
    admin: isAdmin(state, deviceId),
    perms: perms.slice(),
    preset: presetOf(perms),
    plaintext: perms.some((perm) => READ_PERMS.includes(perm)),
  };
};

export {
  PERMS,
  READ_PERMS,
  PRESETS,
  isPerms,
  checkPerms,
  normalizePerms,
  presetPerms,
  presetOf,
  reducesRead,
  can,
  isAdmin,
  canAdminister,
  assertCan,
  canFiles,
  mayReceiveKeys,
  mayDecrypt,
  capabilitiesOf,
};
