import {
  fail,
  b64u,
  unb64u,
  hex,
  isB64u,
  hasExactKeys,
  canonical,
  canonicalText,
  parseCanonical,
  prefix,
  concat,
  utf8,
} from './canonical.js';
import { randomBytes, sha256, hkdf, aesSeal, aesOpen } from './suite.js';
import {
  isDeviceId,
  isEventId,
  isRandomId,
  isUserId,
  randomId,
} from './ids.js';
import { mayDecrypt } from './permissions.js';
import {
  OPERATION_MAX_BYTES,
  signOperation,
  verifyOperation,
} from './operation-auth.js';
import { involves, parseScope } from './scopes.js';

const VERSION = 1;
const HEADER_MAX_BYTES = 2048;
const CT_MAX_BYTES = 48000;
const TAG_BYTES = 16;
const PLAINTEXT_MAX_BYTES = CT_MAX_BYTES - TAG_BYTES;
const MAX_DEPS = 16;
const MAX_EPOCH = 0xffffffff;
const TYPE = /^[a-z][a-z0-9-]{0,31}$/;
const HEADER_NAMES = [
  'v',
  'scope',
  'userId',
  'deviceId',
  'membershipHead',
  'keyEpoch',
  'keyId',
  'opId',
  'ctr',
  'type',
  'deps',
  'salt',
];
const RECORD_NAMES = [...HEADER_NAMES, 'ct', 'sig'];

const REFUSALS = new Map([
  ['op/size', 'reject'],
  ['op/parse', 'reject'],
  ['op/version', 'reject'],
  ['op/scope', 'reject'],
  ['op/unknown-sender', 'defer'],
  ['op/unknown-head', 'defer'],
  ['op/branch', 'reject'],
  ['op/not-member', 'reject'],
  ['op/signature', 'reject'],
  ['op/denied', 'reject'],
  ['op/stale-epoch', 'reject'],
  ['op/revoked', 'quarantine'],
  ['op/no-access', 'reject'],
  ['op/key-mismatch', 'reject'],
  ['op/no-key', 'defer'],
  ['op/decrypt', 'reject'],
  ['op/invalid', 'reject'],
]);

const VERIFY_CODES = new Map([
  ['operation/unknown-head', 'op/unknown-head'],
  ['operation/branch', 'op/branch'],
  ['operation/inactive', 'op/not-member'],
  ['operation/signature', 'op/signature'],
  ['operation/denied', 'op/denied'],
]);

const refuse = (code, reason) => {
  const error = new Error(code);
  error.refusal = { code, reason };
  return error;
};

const isNumber = (value) =>
  Number.isSafeInteger(value) && value >= 0 && value <= MAX_EPOCH;

const isDeps = (deps) =>
  Array.isArray(deps) &&
  deps.length <= MAX_DEPS &&
  deps.every((id, i) => isRandomId(id) && (i === 0 || deps[i - 1] < id));

const checkHeader = (record) => {
  const isIds =
    isUserId(record.userId) &&
    isDeviceId(record.deviceId) &&
    isEventId(record.membershipHead) &&
    isRandomId(record.keyId) &&
    isRandomId(record.opId) &&
    isB64u(record.salt, 16);
  const isType = typeof record.type === 'string' && TYPE.test(record.type);
  const isCounter = isNumber(record.ctr) && record.ctr >= 1;
  const isShape = isIds && isType && isCounter && isNumber(record.keyEpoch);
  if (!isShape || !isDeps(record.deps)) throw refuse('op/parse', 'field');
  if (typeof record.scope !== 'string') throw refuse('op/parse', 'scope');
};

const headerOf = (record) => {
  const header = {};
  for (const name of HEADER_NAMES) header[name] = record[name];
  return header;
};

const readOperation = (text) => {
  const isText = typeof text === 'string' && text.length <= OPERATION_MAX_BYTES;
  if (!isText) throw refuse('op/size');
  let record = null;
  try {
    record = parseCanonical(text, OPERATION_MAX_BYTES);
  } catch (error) {
    throw refuse('op/parse', error.code);
  }
  if (!hasExactKeys(record, RECORD_NAMES)) throw refuse('op/parse', 'fields');
  if (record.v !== VERSION) throw refuse('op/version');
  checkHeader(record);
  const isCt = typeof record.ct === 'string' && isB64u(record.ct);
  const isSig = isB64u(record.sig, 64);
  if (!isCt || !isSig) throw refuse('op/parse', 'bytes');
  const ct = unb64u(record.ct);
  const isSized = ct.length >= TAG_BYTES && ct.length <= CT_MAX_BYTES;
  if (!isSized) throw refuse('op/size');
  const header = headerOf(record);
  if (canonical(header, HEADER_MAX_BYTES + 1).length > HEADER_MAX_BYTES) {
    throw refuse('op/size', 'header');
  }
  const key = `${header.deviceId}/${header.opId}`;
  return { record, header, ct, sig: record.sig, key };
};

const digestOf = async (text) => hex(await sha256(utf8(text)));

const headerHash = (header) => sha256(canonical(header, HEADER_MAX_BYTES));

const deriveOperation = async (contentKey, header) => {
  const hash = await headerHash(header);
  const info = concat(prefix('op-key'), hash);
  const salt = unb64u(header.salt, 16);
  const okm = await hkdf(contentKey, salt, info, 44);
  return { hash, key: okm.slice(0, 32), nonce: okm.slice(32, 44) };
};

const sealOperation = async (options) => {
  const { keyring, scope: text, state, deviceId, signPrivate } = options;
  const { type, plaintext, ctr, deps = [] } = options;
  const { opId = randomId(), salt = randomBytes(16) } = options;
  const scope = parseScope(text);
  if (!involves(scope, state.userId)) fail('op/scope');
  const ref = options.ref ?? keyring.latest(text, state.userId);
  if (ref === null) fail('op/no-key');
  if (ref.epoch < state.epoch) fail('op/stale-epoch');
  const isPlain = plaintext instanceof Uint8Array;
  if (!isPlain || plaintext.length > PLAINTEXT_MAX_BYTES) fail('op/size');
  const header = {
    v: VERSION,
    scope: text,
    userId: state.userId,
    deviceId,
    membershipHead: state.head,
    keyEpoch: ref.epoch,
    keyId: ref.keyId,
    opId,
    ctr,
    type,
    deps: deps.toSorted(),
    salt: b64u(salt),
  };
  try {
    checkHeader(header);
  } catch (error) {
    fail(error.refusal.code);
  }
  const { hash, key, nonce } = await deriveOperation(
    keyring.material(ref),
    header,
  );
  const ct = await aesSeal(key, nonce, plaintext, hash);
  const body = { ...header, ct: b64u(ct) };
  const sig = await signOperation(signPrivate, body);
  const sealed = canonicalText({ ...body, sig });
  if (sealed.length > OPERATION_MAX_BYTES) fail('op/size');
  const digest = await digestOf(sealed);
  return { text: sealed, header, opId, key: `${deviceId}/${opId}`, digest };
};

const verifySender = async (parsed, resolve) => {
  const { header, ct, sig } = parsed;
  const scope = parseScope(header.scope);
  const store = await resolve(header.userId);
  if (store === null) throw refuse('op/unknown-sender');
  const capability =
    scope.class === 'personal' ? 'write-personal' : 'send-message';
  try {
    return await verifyOperation({
      store,
      body: { ...header, ct: b64u(ct) },
      signature: sig,
      deviceId: header.deviceId,
      head: header.membershipHead,
      capability,
      scope,
      allowRevoked: true,
    });
  } catch (error) {
    const code = VERIFY_CODES.get(error.code);
    if (code === undefined) throw error;
    throw refuse(code);
  }
};

const checkLocal = async (header, local, resolve) => {
  const scope = parseScope(header.scope);
  const store = await resolve(local.userId);
  if (store === null) throw refuse('op/no-access');
  const { state } = await store.status();
  const isAllowed = mayDecrypt(state, local.deviceId, scope, true);
  if (!isAllowed) throw refuse('op/no-access');
};

const keyFor = (header, keyring) => {
  const ref = keyring.find(header.scope, header.keyId);
  if (ref === null) throw refuse('op/no-key');
  const isSame = ref.owner === header.userId && ref.epoch === header.keyEpoch;
  if (!isSame) throw refuse('op/key-mismatch');
  return ref;
};

const decryptOperation = async (parsed, keyring) => {
  const { header, ct } = parsed;
  const ref = keyFor(header, keyring);
  const { hash, key, nonce } = await deriveOperation(
    keyring.material(ref),
    header,
  );
  try {
    return await aesOpen(key, nonce, ct, hash);
  } catch {
    throw refuse('op/decrypt');
  }
};

const run = async (options, trace) => {
  const { text, resolve, keyring, validate, local, certified } = options;
  const parsed = readOperation(text);
  const { header } = parsed;
  let scope = null;
  try {
    scope = parseScope(header.scope);
  } catch {
    throw refuse('op/scope');
  }
  if (!involves(scope, header.userId)) throw refuse('op/scope');
  const sender = await verifySender(parsed, resolve);
  trace.authentic = true;
  if (header.keyEpoch < sender.state.epoch) throw refuse('op/stale-epoch');
  if (sender.revokedAfter) {
    const digest = await digestOf(text);
    const verdict =
      certified === undefined ? false : await certified(header, digest);
    if (verdict !== true) throw refuse('op/revoked');
  }
  if (local !== undefined) await checkLocal(header, local, resolve);
  const plaintext = await decryptOperation(parsed, keyring);
  const valid = await validate({ plaintext, header, sender });
  if (valid !== true) {
    const reason = typeof valid === 'string' ? valid : undefined;
    throw refuse('op/invalid', reason);
  }
  return { ok: true, header, plaintext, key: parsed.key, sender };
};

const openOperation = async (options) => {
  if (typeof options.validate !== 'function') fail('op/validator');
  const trace = { authentic: false };
  try {
    return await run(options, trace);
  } catch (error) {
    const { refusal } = error;
    if (refusal === undefined) throw error;
    const { code, reason } = refusal;
    const disposition = REFUSALS.get(code);
    const { authentic } = trace;
    return { ok: false, code, disposition, reason: reason ?? null, authentic };
  }
};

export {
  VERSION,
  HEADER_MAX_BYTES,
  CT_MAX_BYTES,
  PLAINTEXT_MAX_BYTES,
  MAX_DEPS,
  REFUSALS,
  readOperation,
  digestOf,
  headerHash,
  deriveOperation,
  sealOperation,
  openOperation,
};
