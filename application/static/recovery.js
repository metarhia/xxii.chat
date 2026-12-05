import {
  fail,
  utf8,
  concat,
  b64u,
  unb64u,
  hex,
  isB64u,
  canonical,
  canonicalText,
  parseCanonical,
  prefix,
  isPlainObject,
  hasExactKeys,
} from './canonical.js';
import { hash, sign, verify } from './suite.js';
import { sealBase, openBase } from './hpke.js';
import { proveEncPossession } from './identity-records.js';
import { isDeviceId, isUserId } from './ids.js';
import {
  RECOVERY_ISSUER,
  createEvent,
  positionOf,
  recoverPopBody,
} from './membership.js';
import { SECRET_BYTES, deriveKeys } from './recovery-keys.js';

const PACKAGE_VERSION = 1;
const PACKAGE_LABEL = 'XXII-RC1';
const CHECK_BYTES = 4;
const LABEL_FLAT = PACKAGE_LABEL.replace('-', '');
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ARCHIVE_VERSION = 1;
const ARCHIVE_MAX_BYTES = 96 * 1024;
const ARCHIVE_MAX_KEYS = 256;
const SCOPE = /^[A-Za-z0-9:_./-]{1,256}$/;

const fingerprintOf = async (signPublic) => {
  const digest = hex(await hash('recovery-package', signPublic));
  return digest.slice(0, 16).match(/.{4}/g).join(' ');
};

const encode32 = (bytes) => {
  let bits = 0;
  let value = 0;
  let text = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      text += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) text += ALPHABET[(value << (5 - bits)) & 31];
  return text;
};

const decode32 = (text, length) => {
  const bytes = new Uint8Array(length);
  let bits = 0;
  let value = 0;
  let at = 0;
  for (const char of text) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) fail('package/alphabet');
    value = ((value << 5) | index) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      if (at >= length) fail('package/length');
      bytes[at++] = (value >>> (bits - 8)) & 255;
      bits -= 8;
    }
  }
  if (at !== length) fail('package/length');
  if ((value & ((1 << bits) - 1)) !== 0) fail('package/padding');
  return bytes;
};

const checkBytes = async (body) => {
  const digest = await hash('recovery-package', body);
  return digest.slice(0, CHECK_BYTES);
};

const exportPackage = async (secret) => {
  if (secret.length !== SECRET_BYTES) fail('recovery/secret');
  const body = concat(Uint8Array.of(PACKAGE_VERSION), secret);
  const bytes = concat(body, await checkBytes(body));
  const groups = encode32(bytes).match(/.{1,5}/g);
  return `${PACKAGE_LABEL}-${groups.join('-')}`;
};

const importPackage = async (text) => {
  if (typeof text !== 'string' || text.length > 256) fail('package/text');
  const clean = text.toUpperCase().replace(/[\s-]/g, '');
  if (!clean.startsWith(LABEL_FLAT)) fail('package/label');
  const body = clean.slice(LABEL_FLAT.length);
  const total = 1 + SECRET_BYTES + CHECK_BYTES;
  if (Math.ceil((total * 8) / 5) !== body.length) fail('package/length');
  const bytes = decode32(body, total);
  if (bytes[0] !== PACKAGE_VERSION) fail('package/version');
  const payload = bytes.slice(0, 1 + SECRET_BYTES);
  const expected = await checkBytes(payload);
  const isValid = expected.every((b, i) => b === bytes[payload.length + i]);
  if (!isValid) fail('package/checksum');
  return payload.slice(1);
};

const isSameKey = (text, bytes) => text !== null && text === b64u(bytes);

const rehearse = async (packageText, state) => {
  const secret = await importPackage(packageText);
  const keys = await deriveKeys(secret);
  const registered = state.recovery;
  const fingerprint = await fingerprintOf(keys.sign.publicKey);
  const report = {
    fingerprint,
    registered: registered !== null,
    matchesSign: false,
    matchesEnc: false,
    serial: registered === null ? null : registered.serial,
  };
  if (registered === null) return report;
  report.matchesSign = isSameKey(registered.sign, keys.sign.publicKey);
  report.matchesEnc = isSameKey(registered.enc, keys.enc.publicKey);
  return report;
};

const createRecover = async (options) => {
  const {
    state,
    gen,
    keys,
    device,
    perms,
    keep = [],
    recovery,
    time,
  } = options;
  const { epoch = state.epoch + 1 } = options;
  if (state.recovery === null) fail('recover/unregistered');
  const isOwn = isSameKey(state.recovery.sign, keys.sign.publicKey);
  if (!isOwn) fail('recover/credential');
  const serial = state.recovery.serial;
  const position = positionOf(state, gen);
  const body = recoverPopBody(position, device.record.deviceId, serial, epoch);
  const popBytes = await sign(device.signPrivate, 'recover-pop', body, 1024);
  await proveEncPossession(device.encKeys);
  const payload = {
    based: state.head,
    serial,
    device: device.record,
    perms,
    pop: b64u(popBytes),
    epoch,
    keep: keep.toSorted(),
    recovery,
  };
  return createEvent({
    state,
    gen,
    issuer: RECOVERY_ISSUER,
    signPrivate: keys.sign.privateKey,
    action: 'recover',
    payload,
    time,
  });
};

const archiveInfo = (userId) =>
  concat(prefix('recovery-archive'), utf8(userId));

const checkArchiveKeys = (keys) => {
  const isList = Array.isArray(keys);
  if (!isList || keys.length > ARCHIVE_MAX_KEYS) fail('archive/keys');
  const isShape = keys.every(
    (item) =>
      hasExactKeys(item, ['scope', 'epoch', 'key']) &&
      SCOPE.test(item.scope) &&
      Number.isSafeInteger(item.epoch) &&
      item.epoch >= 0 &&
      isB64u(item.key, 32),
  );
  if (!isShape) fail('archive/keys');
  const order = (a, b) => {
    if (a.scope !== b.scope) return a.scope < b.scope ? -1 : 1;
    return a.epoch - b.epoch;
  };
  const sorted = keys.toSorted(order);
  const isUnique = sorted.every(
    (item, i) => i === 0 || order(sorted[i - 1], item) !== 0,
  );
  if (!isUnique) fail('archive/duplicate');
  return sorted;
};

const archiveAad = (header) => canonical(header, 1024);

const createKeyArchive = async (options) => {
  const { userId, deviceId, signPrivate, recoveryEnc, epoch, keys } = options;
  if (!isUserId(userId) || !isDeviceId(deviceId)) fail('archive/ids');
  const items = keys.map((item) => ({
    scope: item.scope,
    epoch: item.epoch,
    key: b64u(item.key),
  }));
  const sorted = checkArchiveKeys(items);
  const header = { v: ARCHIVE_VERSION, userId, device: deviceId, epoch };
  const plaintext = canonical({ keys: sorted }, ARCHIVE_MAX_BYTES);
  const info = archiveInfo(userId);
  const sealed = await sealBase(
    recoveryEnc,
    info,
    archiveAad(header),
    plaintext,
  );
  const body = { ...header, enc: b64u(sealed.enc), ct: b64u(sealed.ct) };
  const signature = await sign(signPrivate, 'archive', body, ARCHIVE_MAX_BYTES);
  return canonicalText({ ...body, sig: b64u(signature) });
};

const readArchive = async (text, state) => {
  const record = parseCanonical(text, ARCHIVE_MAX_BYTES);
  const names = ['v', 'userId', 'device', 'epoch', 'enc', 'ct', 'sig'];
  if (!hasExactKeys(record, names)) fail('archive/fields');
  if (record.v !== ARCHIVE_VERSION) fail('archive/version');
  if (record.userId !== state.userId) fail('archive/user');
  const entry = state.devices.get(record.device);
  if (entry === undefined) fail('archive/device');
  const isShape = isB64u(record.enc, 32) && isB64u(record.sig, 64);
  if (!isShape || typeof record.ct !== 'string') fail('archive/shape');
  const body = {};
  for (const name of names) {
    if (name !== 'sig') body[name] = record[name];
  }
  const key = unb64u(entry.descriptor.sign);
  const signature = unb64u(record.sig);
  const isValid = await verify(
    key,
    'archive',
    body,
    signature,
    ARCHIVE_MAX_BYTES,
  );
  if (!isValid) fail('archive/signature');
  return record;
};

const openKeyArchive = async (text, encKeys, state) => {
  const record = await readArchive(text, state);
  const header = {
    v: record.v,
    userId: record.userId,
    device: record.device,
    epoch: record.epoch,
  };
  const info = archiveInfo(record.userId);
  let plain = null;
  try {
    plain = await openBase(
      unb64u(record.enc, 32),
      encKeys,
      info,
      archiveAad(header),
      unb64u(record.ct),
    );
  } catch {
    return fail('archive/open');
  }
  const value = parseCanonical(plain, ARCHIVE_MAX_BYTES);
  if (!isPlainObject(value) || !hasExactKeys(value, ['keys'])) {
    fail('archive/content');
  }
  const keys = checkArchiveKeys(value.keys);
  const items = keys.map((item) => ({ ...item, key: unb64u(item.key, 32) }));
  return { epoch: record.epoch, device: record.device, keys: items };
};

const recoveryStatus = (state, info = {}) => {
  const { archives = 0, replicas = 0 } = info;
  const registered = state.recovery !== null;
  const hasEnc = registered && state.recovery.enc !== null;
  const hasArchive = archives > 0;
  return {
    registered,
    warning: registered ? null : 'no-recovery-credential',
    authority: registered,
    historyKeys: hasEnc,
    archives,
    replicas,
    historyUsable: hasEnc && hasArchive && replicas > 0,
  };
};

export {
  PACKAGE_VERSION,
  PACKAGE_LABEL,
  fingerprintOf,
  exportPackage,
  importPackage,
  rehearse,
  createRecover,
  createKeyArchive,
  readArchive,
  openKeyArchive,
  recoveryStatus,
};
