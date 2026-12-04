import {
  fail,
  hex,
  b64u,
  unb64u,
  isB64u,
  canonicalText,
  parseCanonical,
  isPlainObject,
  hasExactKeys,
} from './canonical.js';
import {
  SUITE,
  seedToPkcs8,
  importPrivate,
  exportPkcs8,
  publicOf,
  generateSigning,
  generateAgreement,
  hashBody,
  signBytes,
  verifyBytes,
  isSmallOrder,
} from './suite.js';
import { proveEncPossession } from './identity-records.js';
import { deviceIdOf } from './ids.js';

const KEYSET_VERSION = 1;
const KEYSET_MAX_BYTES = 1024;
const SEED_BYTES = 32;
const PKCS8_BYTES = 48;
const PREFIX_BYTES = 16;
const PAIR_KEYS = ['pub', 'pkcs8'];
const BODY_KEYS = ['v', 'suite', 'seq', 'deviceId', 'sign', 'enc', 'createdAt'];
const KEYSET_KEYS = BODY_KEYS.concat('check');
const PROBE = new Uint8Array([120, 120, 105, 105]);

const bodyOf = (record) => {
  const body = {};
  for (const name in record) {
    if (name !== 'check') body[name] = record[name];
  }
  return body;
};

const checksumOf = async (body) =>
  hex(await hashBody('keyset', body, KEYSET_MAX_BYTES));

const checkPair = (pair, kind, label) => {
  if (!hasExactKeys(pair, PAIR_KEYS)) fail(`keyset/${label}`);
  if (!isB64u(pair.pub, SEED_BYTES)) fail(`keyset/${label}-pub`);
  if (!isB64u(pair.pkcs8, PKCS8_BYTES)) fail(`keyset/${label}-pkcs8`);
  const pkcs8 = unb64u(pair.pkcs8);
  const template = seedToPkcs8(kind, new Uint8Array(SEED_BYTES));
  const same = template.subarray(0, PREFIX_BYTES);
  const isShaped = pkcs8
    .subarray(0, PREFIX_BYTES)
    .every((b, i) => b === same[i]);
  if (!isShaped) fail(`keyset/${label}-pkcs8`);
};

const checkShape = (record) => {
  if (!isPlainObject(record)) fail('keyset/shape');
  if (record.v !== KEYSET_VERSION) fail('keyset/version');
  if (!hasExactKeys(record, KEYSET_KEYS)) fail('keyset/fields');
  if (record.suite !== SUITE) fail('keyset/suite');
  const isSeq = Number.isSafeInteger(record.seq) && record.seq >= 1;
  if (!isSeq) fail('keyset/seq');
  if (!Number.isSafeInteger(record.createdAt)) fail('keyset/created');
  checkPair(record.sign, 'ed25519', 'sign');
  checkPair(record.enc, 'x25519', 'enc');
};

const derive = async (kind, pair, label) => {
  const pkcs8 = unb64u(pair.pkcs8);
  const claimed = unb64u(pair.pub);
  const derived = await publicOf(kind, pkcs8);
  const isSame = derived.every((byte, i) => byte === claimed[i]);
  if (!isSame) fail(`keyset/${label}-mismatch`);
  return { pkcs8, publicKey: derived };
};

const checkKeyset = async (input) => {
  const isBytes = typeof input === 'string' || input instanceof Uint8Array;
  const record = isBytes ? parseCanonical(input, KEYSET_MAX_BYTES) : input;
  if (!isBytes) canonicalText(record);
  checkShape(record);
  const body = bodyOf(record);
  const check = await checksumOf(body);
  if (check !== record.check) fail('keyset/checksum');
  const sign = await derive('ed25519', record.sign, 'sign');
  const enc = await derive('x25519', record.enc, 'enc');
  if (isSmallOrder(enc.publicKey)) fail('keyset/enc-small-order');
  const deviceId = await deviceIdOf(sign.publicKey);
  if (deviceId !== record.deviceId) fail('keyset/device-id');
  return { record, deviceId, sign, enc };
};

const buildKeyset = async ({ keys, seq = 1, createdAt = Date.now() }) => {
  const deviceId = await deviceIdOf(keys.sign.publicKey);
  const sign = { pub: b64u(keys.sign.publicKey), pkcs8: b64u(keys.sign.pkcs8) };
  const enc = { pub: b64u(keys.enc.publicKey), pkcs8: b64u(keys.enc.pkcs8) };
  const body = { v: KEYSET_VERSION, suite: SUITE, seq };
  Object.assign(body, { deviceId, sign, enc, createdAt });
  const check = await checksumOf(body);
  const text = canonicalText({ ...body, check });
  const parsed = await checkKeyset(text);
  return { text, record: parsed.record, deviceId };
};

const exportPair = async (pair) => {
  const pkcs8 = await exportPkcs8(pair.privateKey);
  return { publicKey: pair.publicKey, pkcs8 };
};

const selfTest = async (keys) => {
  const probe = PROBE;
  const imported = await importPrivate('ed25519', keys.sign.pkcs8);
  const signature = await signBytes(imported, probe);
  const isValid = await verifyBytes(keys.sign.publicKey, probe, signature);
  if (!isValid) fail('keyset/self-test-sign');
  const agreement = await importPrivate('x25519', keys.enc.pkcs8);
  const pair = { privateKey: agreement, publicKey: keys.enc.publicKey };
  await proveEncPossession(pair);
};

const generateKeys = async () => {
  const sign = await exportPair(await generateSigning(true));
  const enc = await exportPair(await generateAgreement(true));
  const keys = { sign, enc };
  await selfTest(keys);
  return keys;
};

const importKeyset = async (checked) => {
  const { sign, enc, deviceId } = checked;
  return {
    deviceId,
    signPrivate: await importPrivate('ed25519', sign.pkcs8),
    signPublic: sign.publicKey,
    encPrivate: await importPrivate('x25519', enc.pkcs8),
    encPublic: enc.publicKey,
  };
};

const wipeKeys = (keys) => {
  keys.sign.pkcs8.fill(0);
  keys.enc.pkcs8.fill(0);
};

const createKeyset = async ({ seq = 1, createdAt = Date.now() } = {}) => {
  const keys = await generateKeys();
  const built = await buildKeyset({ keys, seq, createdAt });
  wipeKeys(keys);
  return built;
};

export {
  KEYSET_VERSION,
  KEYSET_MAX_BYTES,
  checksumOf,
  checkKeyset,
  buildKeyset,
  generateKeys,
  importKeyset,
  wipeKeys,
  createKeyset,
};
