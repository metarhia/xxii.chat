import { fail, utf8, concat } from './canonical.js';
import {
  seedToPkcs8,
  importPrivate,
  publicOf,
  generateAgreement,
  deriveSecret,
  hkdfExtract,
  hkdfExpand,
  aesSeal,
  aesOpen,
} from './suite.js';

const KEM_ID = 0x0020;
const KDF_ID = 0x0001;
const AEAD_ID = 0x0002;
const KEY_LENGTH = 32;
const NONCE_LENGTH = 12;
const TAG_LENGTH = 16;
const HASH_LENGTH = 32;

const EMPTY = new Uint8Array(0);
const VERSION = utf8('HPKE-v1');

const i2osp = (value, length) => {
  const bytes = new Uint8Array(length);
  for (let i = length - 1; i >= 0; i--) {
    bytes[i] = value % 256;
    value = Math.floor(value / 256);
  }
  return bytes;
};

const KEM_SUITE = concat(utf8('KEM'), i2osp(KEM_ID, 2));
const suiteFor = (aeadId) =>
  concat(utf8('HPKE'), i2osp(KEM_ID, 2), i2osp(KDF_ID, 2), i2osp(aeadId, 2));

const labeledExtract = (suite, salt, label, ikm) =>
  hkdfExtract(salt, concat(VERSION, suite, utf8(label), ikm));

const labeledExpand = (suite, prk, label, info, length) => {
  const labeled = concat(i2osp(length, 2), VERSION, suite, utf8(label), info);
  return hkdfExpand(prk, labeled, length);
};

const extractAndExpand = async (dh, context) => {
  const prk = await labeledExtract(KEM_SUITE, EMPTY, 'eae_prk', dh);
  return labeledExpand(KEM_SUITE, prk, 'shared_secret', context, HASH_LENGTH);
};

const keySchedule = async (sharedSecret, info, aeadId, keyLength) => {
  const suite = suiteFor(aeadId);
  const pskIdHash = await labeledExtract(suite, EMPTY, 'psk_id_hash', EMPTY);
  const infoHash = await labeledExtract(suite, EMPTY, 'info_hash', info);
  const context = concat(Uint8Array.of(0), pskIdHash, infoHash);
  const secret = await labeledExtract(suite, sharedSecret, 'secret', EMPTY);
  const key = await labeledExpand(suite, secret, 'key', context, keyLength);
  const nonce = await labeledExpand(
    suite,
    secret,
    'base_nonce',
    context,
    NONCE_LENGTH,
  );
  const exporter = await labeledExpand(
    suite,
    secret,
    'exp',
    context,
    HASH_LENGTH,
  );
  return { suite, key, baseNonce: nonce, exporterSecret: exporter, seq: 0 };
};

const encapWith = async (ephemeral, recipientPublic) => {
  const dh = await deriveSecret(ephemeral.privateKey, recipientPublic);
  const context = concat(ephemeral.publicKey, recipientPublic);
  return {
    enc: ephemeral.publicKey,
    sharedSecret: await extractAndExpand(dh, context),
  };
};

const encapAndSchedule = async (ephemeral, recipientPublic, info, ids) => {
  const { enc, sharedSecret } = await encapWith(ephemeral, recipientPublic);
  const { aeadId, keyLength } = ids;
  const context = await keySchedule(sharedSecret, info, aeadId, keyLength);
  return { enc, sharedSecret, context };
};

const decapAndSchedule = async (enc, recipient, info, ids) => {
  const dh = await deriveSecret(recipient.privateKey, enc);
  const kemContext = concat(enc, recipient.publicKey);
  const sharedSecret = await extractAndExpand(dh, kemContext);
  const { aeadId, keyLength } = ids;
  const context = await keySchedule(sharedSecret, info, aeadId, keyLength);
  return { sharedSecret, context };
};

const SUITE_IDS = { aeadId: AEAD_ID, keyLength: KEY_LENGTH };

const setupBaseS = async (recipientPublic, info) => {
  const ephemeral = await generateAgreement();
  const ids = SUITE_IDS;
  const result = await encapAndSchedule(ephemeral, recipientPublic, info, ids);
  return { enc: result.enc, context: result.context };
};

const setupBaseR = async (enc, recipient, info) => {
  const result = await decapAndSchedule(enc, recipient, info, SUITE_IDS);
  return result.context;
};

const nextNonce = (context) => {
  if (context.seq >= Number.MAX_SAFE_INTEGER) fail('hpke/sequence');
  const nonce = context.baseNonce.slice();
  const sequence = i2osp(context.seq, NONCE_LENGTH);
  for (let i = 0; i < NONCE_LENGTH; i++) nonce[i] ^= sequence[i];
  return nonce;
};

const seal = async (context, aad, plaintext) => {
  const nonce = nextNonce(context);
  const sealed = await aesSeal(context.key, nonce, plaintext, aad);
  context.seq++;
  return sealed;
};

const open = async (context, aad, ciphertext) => {
  const nonce = nextNonce(context);
  const plain = await aesOpen(context.key, nonce, ciphertext, aad);
  context.seq++;
  return plain;
};

const exportSecret = (context, exporterContext, length) => {
  const { suite, exporterSecret } = context;
  return labeledExpand(suite, exporterSecret, 'sec', exporterContext, length);
};

const sealBase = async (recipientPublic, info, aad, plaintext) => {
  const { enc, context } = await setupBaseS(recipientPublic, info);
  return { enc, ct: await seal(context, aad, plaintext) };
};

const openBase = async (enc, recipient, info, aad, ciphertext) => {
  const context = await setupBaseR(enc, recipient, info);
  return open(context, aad, ciphertext);
};

const deriveKeyPair = async (ikm) => {
  const prk = await labeledExtract(KEM_SUITE, EMPTY, 'dkp_prk', ikm);
  const seed = await labeledExpand(KEM_SUITE, prk, 'sk', EMPTY, 32);
  const pkcs8 = seedToPkcs8('x25519', seed);
  const privateKey = await importPrivate('x25519', pkcs8);
  const publicKey = await publicOf('x25519', pkcs8);
  return { seed, privateKey, publicKey };
};

const keyPairFromSeed = async (seed) => {
  const pkcs8 = seedToPkcs8('x25519', seed);
  const privateKey = await importPrivate('x25519', pkcs8);
  return { privateKey, publicKey: await publicOf('x25519', pkcs8) };
};

const setupBaseSForTest = async (recipientPublic, info, seed, ids) => {
  const ephemeral = await keyPairFromSeed(seed);
  return encapAndSchedule(ephemeral, recipientPublic, info, ids);
};

const setupBaseRForTest = (enc, recipient, info, ids) =>
  decapAndSchedule(enc, recipient, info, ids);

export {
  KEM_ID,
  KDF_ID,
  AEAD_ID,
  TAG_LENGTH,
  setupBaseS,
  setupBaseR,
  seal,
  open,
  exportSecret,
  sealBase,
  openBase,
  deriveKeyPair,
  keyPairFromSeed,
  setupBaseSForTest,
  setupBaseRForTest,
};
