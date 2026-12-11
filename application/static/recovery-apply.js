import {
  fail,
  b64u,
  unb64u,
  isB64u,
  isHex,
  canonical,
  hasExactKeys,
  parseCanonical,
} from './canonical.js';
import { isDeviceId, isRandomId, isUserId } from './ids.js';
import { can, isAdmin } from './permissions.js';
import { parseScope } from './scopes.js';
import { openOperation, sealOperation } from './protected-operation.js';
import { RECOVERY_ID, RECOVERY_SALT, recoveryHash } from './checkpoint.js';

const VERSION = 1;
const TYPE = 'recovery';
const WRAPPER_MAX_BYTES = 47000;
const REASON = /^[a-z][a-z/-]{0,63}$/;

const DESTRUCTIVE = new Set(['delete', 'settings', 'reset']);
const FORBIDDEN = new Set(['device-state']);

const WRAPPER_KEYS = ['v', 'original', 'reason', 'inner'];
const ORIGINAL_KEYS = ['scope', 'userId', 'deviceId', 'opId', 'digest'];

const lineOf = (original) =>
  `${original.deviceId}/${original.opId}/${original.digest}`;

const recoveryOpIdOf = async (original) => {
  const bytes = await recoveryHash(RECOVERY_ID, lineOf(original));
  return b64u(bytes.slice(0, 16));
};

const recoverySaltOf = async (original) => {
  const bytes = await recoveryHash(RECOVERY_SALT, lineOf(original));
  return bytes.slice(0, 16);
};

const originalOf = (header, digest) => {
  const { scope, userId, deviceId, opId } = header;
  return { scope, userId, deviceId, opId, digest };
};

const isOriginal = (original) => {
  if (!hasExactKeys(original, ORIGINAL_KEYS)) return false;
  try {
    parseScope(original.scope);
  } catch {
    return false;
  }
  return (
    isUserId(original.userId) &&
    isDeviceId(original.deviceId) &&
    isRandomId(original.opId) &&
    isHex(original.digest, 32)
  );
};

const wrap = (original, reason, inner) =>
  canonical(
    { v: VERSION, original, reason, inner: b64u(inner) },
    WRAPPER_MAX_BYTES,
  );

const unwrap = (plaintext) => {
  const record = parseCanonical(plaintext, WRAPPER_MAX_BYTES);
  if (!hasExactKeys(record, WRAPPER_KEYS)) fail('recovery/shape');
  if (record.v !== VERSION || !isOriginal(record.original)) {
    fail('recovery/shape');
  }
  if (typeof record.reason !== 'string' || !REASON.test(record.reason)) {
    fail('recovery/reason');
  }
  if (!isB64u(record.inner)) fail('recovery/shape');
  const { original, reason } = record;
  return { original, reason, inner: unb64u(record.inner) };
};

const validateRecovery = async (input, options) => {
  const { plaintext, header, sender } = input;
  let read = null;
  try {
    read = unwrap(plaintext);
  } catch (error) {
    return error.code ?? 'recovery/shape';
  }
  const { original, inner } = read;
  if (header.type !== TYPE) return 'recovery/type';
  if (original.scope !== header.scope) return 'recovery/scope';
  if (original.userId !== header.userId) return 'recovery/foreign-author';
  if (original.deviceId === header.deviceId) return 'recovery/self';
  const personal = parseScope(header.scope).class === 'personal';
  if (personal && !isAdmin(sender.state, header.deviceId)) {
    return 'recovery/admin-required';
  }
  const isRevoked = sender.state.revoked.has(original.deviceId);
  if (!isRevoked) return 'recovery/not-revoked';
  const expected = await recoveryOpIdOf(original);
  if (header.opId !== expected) return 'recovery/opid';
  const check = { plaintext: inner, header, sender };
  const valid = await options.validateInner(check);
  if (valid === true) return true;
  return typeof valid === 'string' ? valid : 'recovery/invalid';
};

const unwrapRecovery = (opened) => {
  if (opened.header.type !== TYPE) fail('recovery/type');
  return unwrap(opened.plaintext);
};

const authorize = (options) => {
  const { header, state, actor, confirm = {}, kind } = options;
  const scope = parseScope(header.scope);
  if (!state.devices.has(actor)) return 'recovery/denied';
  const capability =
    scope.class === 'personal' ? 'write-personal' : 'send-message';
  if (!can(state, actor, capability, scope)) return 'recovery/denied';
  if (header.userId !== state.userId) return 'recovery/foreign-author';
  if (!state.revoked.has(header.deviceId)) return 'recovery/not-revoked';
  const needsAdmin = scope.class === 'personal';
  if (needsAdmin && !isAdmin(state, actor)) return 'recovery/admin-required';
  if (confirm.user !== true) return 'recovery/unconfirmed';
  if (FORBIDDEN.has(kind)) return 'recovery/device-state';
  const isDestructive = DESTRUCTIVE.has(kind);
  if (isDestructive && confirm.destructive !== true) {
    return 'recovery/destructive';
  }
  return null;
};

const opened = async (quarantine, id, context) => {
  const text = quarantine.take(id);
  const result = await openOperation({
    ...context,
    text,
    certified: () => true,
  });
  if (result.ok) return { ok: true, result, text };
  const reason = result.code;
  const isKey = reason === 'op/no-key' || reason === 'op/no-access';
  const code = isKey ? 'recovery/unavailable' : 'recovery/unreadable';
  return { ok: false, code, reason };
};

const inspectCandidate = async (options) => {
  const { quarantine, id, context, describe } = options;
  const meta = quarantine.get(id);
  if (meta === null) return { ok: false, code: 'recovery/unknown' };
  if (meta.status !== 'held') {
    return { ok: false, code: `recovery/${meta.status}` };
  }
  const read = await opened(quarantine, id, context);
  if (!read.ok) return read;
  const { header, plaintext, sender } = read.result;
  const what = await describe({ plaintext, header });
  const author = sender.state.devices.get(header.deviceId);
  return {
    ok: true,
    id,
    kind: what.kind,
    targets: what.targets ?? [],
    conflicts: what.conflicts ?? [],
    summary: what.summary ?? null,
    claimed: { time: what.time ?? null, trusted: false },
    origin: meta.provenance,
    author: {
      deviceId: header.deviceId,
      name: author === undefined ? null : author.descriptor.name,
    },
    scope: header.scope,
    reason: meta.provenance.code,
    plaintext,
  };
};

const sealReapply = async (options, read, kind) => {
  const { quarantine, id, actor, state, keyring, rewrite } = options;
  const ctr = typeof options.ctr === 'function' ? options.ctr() : options.ctr;
  const { header, plaintext } = read.result;
  const meta = quarantine.get(id);
  const original = originalOf(header, meta.digest);
  const opId = await recoveryOpIdOf(original);
  const salt = await recoverySaltOf(original);
  const inner = await rewrite({ plaintext, header, opId });
  const body = wrap(original, 'manual-recovery', inner);
  const sender = { state, deviceId: actor.deviceId };
  const check = { plaintext: inner, header: { ...header, opId }, sender };
  const valid = await options.validateInner(check);
  if (valid !== true) {
    const reason = typeof valid === 'string' ? valid : kind;
    return { ok: false, code: 'recovery/invalid', reason };
  }
  try {
    const sealed = await sealOperation({
      keyring,
      scope: header.scope,
      state,
      deviceId: actor.deviceId,
      signPrivate: actor.signPrivate,
      type: TYPE,
      plaintext: body,
      ctr,
      opId,
      salt,
    });
    return { ok: true, sealed };
  } catch (error) {
    return { ok: false, code: 'recovery/seal', reason: error.code ?? null };
  }
};

const prepareReapply = async (options) => {
  const { quarantine, id, context, describe, state, actor, confirm } = options;
  const prior = quarantine.reapplyOf(id);
  if (prior !== null) {
    const { opId, text, digest } = prior;
    return { ok: true, duplicate: true, opId, text, digest };
  }
  const meta = quarantine.get(id);
  if (meta === null) return { ok: false, code: 'recovery/unknown' };
  if (meta.status !== 'held') {
    return { ok: false, code: `recovery/${meta.status}` };
  }
  const read = await opened(quarantine, id, context);
  if (!read.ok) return read;
  const { header, plaintext } = read.result;
  const what = await describe({ plaintext, header });
  const denial = authorize({
    header,
    state,
    actor: actor.deviceId,
    confirm,
    kind: what.kind,
  });
  if (denial !== null) return { ok: false, code: denial };
  const made = await sealReapply(options, read, what.kind);
  if (!made.ok) return made;
  const { text, opId, digest } = made.sealed;
  quarantine.prepare(id, { opId, digest, text });
  return { ok: true, duplicate: false, opId, text, digest };
};

const completeReapply = (options) => options.quarantine.complete(options.id);

const discardCandidate = (options) => {
  const { quarantine, id } = options;
  return quarantine.discard(id);
};

const reapplyAll = async (options) => {
  const { quarantine, ids = quarantine.list().map((m) => m.id) } = options;
  const confirm = { ...options.confirm, destructive: false };
  const done = [];
  const skipped = [];
  for (const id of ids) {
    const result = await prepareReapply({ ...options, id, confirm });
    if (result.ok) done.push({ id, ...result });
    else skipped.push({ id, code: result.code });
  }
  return { done, skipped };
};

export {
  VERSION,
  TYPE,
  DESTRUCTIVE,
  FORBIDDEN,
  recoveryOpIdOf,
  recoverySaltOf,
  validateRecovery,
  unwrapRecovery,
  authorize,
  inspectCandidate,
  prepareReapply,
  completeReapply,
  discardCandidate,
  reapplyAll,
};
