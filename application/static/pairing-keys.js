import {
  fail,
  b64u,
  unb64u,
  utf8,
  concat,
  canonical,
  prefix,
} from './canonical.js';
import {
  hashBody,
  hmac,
  hmacVerify,
  hkdfExtract,
  hkdfExpand,
  deriveSecret,
  aesSeal,
  aesOpen,
} from './suite.js';
import { VERSION, INNER_MAX, MESSAGE_MAX } from './pairing.js';

const TRANSCRIPT_MAX_BYTES = 4096;
const SAS_MODULUS = 10n ** 8n;
const NONCE_BYTES = 12;
const COUNTER_MAX = 2 ** 32;

const label = (name, ...parts) =>
  concat(prefix('pair-confirm'), utf8(name), ...parts);

const transcriptOf = (fields) =>
  hashBody('pair-transcript', fields, TRANSCRIPT_MAX_BYTES);

const termsTranscript = (base, terms, rev) => {
  const { perms, history, admission } = terms;
  const body = { base: b64u(base), rev, perms, history, admission };
  return hashBody('pair-transcript', body, TRANSCRIPT_MAX_BYTES);
};

const commitOf = (fields) =>
  hashBody('pair-commit', fields, TRANSCRIPT_MAX_BYTES);

const sasOf = (bytes) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, 8);
  const digits = `${view.getBigUint64(0) % SAS_MODULUS}`.padStart(8, '0');
  return `${digits.slice(0, 4)} ${digits.slice(4)}`;
};

const deriveKeys = async ({ privateKey, peerPublic, secret, base }) => {
  const shared = await deriveSecret(privateKey, peerPublic);
  const salt = secret === null ? new Uint8Array(0) : secret;
  const prk = await hkdfExtract(salt, shared);
  const expand = (name) => hkdfExpand(prk, label(name, base), 32);
  const sasInfo = concat(prefix('pair-sas'), base);
  const sasBytes = await hkdfExpand(prk, sasInfo, 8);
  return {
    macA: await expand('mac-A'),
    macB: await expand('mac-B'),
    encAB: await expand('enc-AB'),
    encBA: await expand('enc-BA'),
    sas: sasOf(sasBytes),
  };
};

const proofMac = (key, base) => hmac(key, label('proof', base));

const verifyProofMac = (key, base, mac) =>
  hmacVerify(key, label('proof', base), mac);

const approveMac = (key, terms) => hmac(key, label('approve', terms));

const verifyApproveMac = (key, terms, mac) =>
  hmacVerify(key, label('approve', terms), mac);

const nonceOf = (counter) => {
  if (!Number.isSafeInteger(counter) || counter >= COUNTER_MAX) {
    fail('pairing/counter');
  }
  const nonce = new Uint8Array(NONCE_BYTES);
  new DataView(nonce.buffer).setUint32(8, counter);
  return nonce;
};

const aadOf = (id, direction, counter) =>
  concat(prefix('pair-confirm'), utf8(`${id}\0${direction}\0${counter}`));

const sealInner = async (key, id, direction, counter, inner) => {
  const plain = canonical(inner, INNER_MAX);
  const aad = aadOf(id, direction, counter);
  const ct = await aesSeal(key, nonceOf(counter), plain, aad);
  const record = { v: VERSION, t: 'sealed', id, n: counter, ct: b64u(ct) };
  return record;
};

const openInner = async (key, record, direction) => {
  const { id, n } = record;
  if (!Number.isSafeInteger(n) || n < 0) fail('pairing/counter');
  const ct = unb64u(record.ct);
  if (ct.length > MESSAGE_MAX) fail('pairing/size');
  const aad = aadOf(id, direction, n);
  return aesOpen(key, nonceOf(n), ct, aad);
};

export {
  transcriptOf,
  termsTranscript,
  commitOf,
  deriveKeys,
  sasOf,
  proofMac,
  verifyProofMac,
  approveMac,
  verifyApproveMac,
  nonceOf,
  aadOf,
  sealInner,
  openInner,
};
