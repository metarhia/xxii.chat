import {
  fail,
  utf8,
  concat,
  hex,
  unhex,
  unb64u,
  domainBytes,
  signedBytes,
} from './canonical.js';

const SUITE = 'xxii-md-v1';
const ALG_ED25519 = 1;

const KINDS = {
  ed25519: {
    name: 'Ed25519',
    usages: ['sign'],
    pkcs8: '302e020100300506032b657004220420',
  },
  x25519: {
    name: 'X25519',
    usages: ['deriveBits'],
    pkcs8: '302e020100300506032b656e04220420',
  },
};

const ORDER = (1n << 252n) + 27742317777372353535851937790883648493n;
const PRIME = (1n << 255n) - 19n;

const SMALL_ORDER = new Set([
  '0000000000000000000000000000000000000000000000000000000000000000',
  '0100000000000000000000000000000000000000000000000000000000000000',
  'e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800',
  '5f9c95bca3508c24b1d0b1559c83ef5b04445cc4581c8e86d8224eddd09f1157',
  'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  'edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  'eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
]);

const subtle = () => globalThis.crypto.subtle;

const randomBytes = (length) =>
  globalThis.crypto.getRandomValues(new Uint8Array(length));

const sha256 = async (bytes) =>
  new Uint8Array(await subtle().digest('SHA-256', bytes));

const hash = async (purpose, bytes) => sha256(domainBytes(purpose, bytes));

const hashBody = async (purpose, body, maxBytes) =>
  sha256(signedBytes(purpose, body, maxBytes));

const littleEndian = (bytes) => {
  let value = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) {
    value = (value << 8n) | BigInt(bytes[i]);
  }
  return value;
};

const isSmallOrder = (publicKey) => {
  if (publicKey.length !== 32) return true;
  const masked = publicKey.slice();
  masked[31] &= 0x7f;
  return SMALL_ORDER.has(hex(masked));
};

const isAgreementPublic = (publicKey) => {
  if (publicKey.length !== 32 || publicKey[31] > 0x7f) return false;
  if (littleEndian(publicKey) >= PRIME) return false;
  return !isSmallOrder(publicKey);
};

const seedToPkcs8 = (kind, seed) => {
  if (seed.length !== 32) fail('key/length');
  return concat(unhex(KINDS[kind].pkcs8), seed);
};

const importPrivate = (kind, pkcs8, extractable = false) => {
  const { name, usages } = KINDS[kind];
  return subtle().importKey('pkcs8', pkcs8, name, extractable, usages);
};

const publicOf = async (kind, pkcs8) => {
  const key = await importPrivate(kind, pkcs8, true);
  const jwk = await subtle().exportKey('jwk', key);
  return unb64u(jwk.x, 32);
};

const generate = async (kind, extractable) => {
  const { name } = KINDS[kind];
  const usages = kind === 'ed25519' ? ['sign', 'verify'] : ['deriveBits'];
  const pair = await subtle().generateKey(name, extractable, usages);
  const publicKey = new Uint8Array(
    await subtle().exportKey('raw', pair.publicKey),
  );
  return { privateKey: pair.privateKey, publicKey };
};

const generateSigning = (extractable = false) =>
  generate('ed25519', extractable);

const generateAgreement = (extractable = false) =>
  generate('x25519', extractable);

const signBytes = async (privateKey, bytes) =>
  new Uint8Array(await subtle().sign('Ed25519', privateKey, bytes));

const verifyBytes = async (publicKey, bytes, signature) => {
  if (publicKey.length !== 32 || signature.length !== 64) return false;
  if (littleEndian(signature.subarray(32)) >= ORDER) return false;
  try {
    const key = await subtle().importKey('raw', publicKey, 'Ed25519', false, [
      'verify',
    ]);
    return await subtle().verify('Ed25519', key, signature, bytes);
  } catch {
    return false;
  }
};

const sign = async (privateKey, purpose, body, maxBytes) =>
  signBytes(privateKey, signedBytes(purpose, body, maxBytes));

const verify = async (publicKey, purpose, body, signature, maxBytes) =>
  verifyBytes(publicKey, signedBytes(purpose, body, maxBytes), signature);

const importAgreementPublic = async (publicKey) => {
  if (!isAgreementPublic(publicKey)) fail('x25519/small-order');
  return subtle().importKey('raw', publicKey, 'X25519', false, []);
};

const deriveSecret = async (privateKey, publicKey) => {
  const key = await importAgreementPublic(publicKey);
  const algorithm = { name: 'X25519', public: key };
  const bits = await subtle().deriveBits(algorithm, privateKey, 256);
  const secret = new Uint8Array(bits);
  if (secret.every((byte) => byte === 0)) fail('x25519/zero-secret');
  return secret;
};

const hmacKey = (key, usage) =>
  subtle().importKey(
    'raw',
    key.length === 0 ? new Uint8Array(32) : key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage],
  );

const hmac = async (key, data) => {
  const signing = await hmacKey(key, 'sign');
  return new Uint8Array(await subtle().sign('HMAC', signing, data));
};

const hmacVerify = async (key, data, mac) => {
  const verifying = await hmacKey(key, 'verify');
  return subtle().verify('HMAC', verifying, mac, data);
};

const hkdfExtract = (salt, ikm) =>
  hmac(salt.length === 0 ? new Uint8Array(32) : salt, ikm);

const hkdfExpand = async (prk, info, length) => {
  if (length > 255 * 32) fail('hkdf/length');
  const blocks = [];
  let block = new Uint8Array(0);
  for (let i = 1; blocks.length * 32 < length; i++) {
    block = await hmac(prk, concat(block, info, Uint8Array.of(i)));
    blocks.push(block);
  }
  return concat(...blocks).slice(0, length);
};

const hkdf = async (ikm, salt, info, length) => {
  const key = await subtle().importKey('raw', ikm, 'HKDF', false, [
    'deriveBits',
  ]);
  const algorithm = { name: 'HKDF', hash: 'SHA-256', salt, info };
  return new Uint8Array(await subtle().deriveBits(algorithm, key, length * 8));
};

const aesKey = (key, usage) => {
  if (key.length !== 32) fail('aes/key-length');
  return subtle().importKey('raw', key, 'AES-GCM', false, [usage]);
};

const aesSeal = async (key, nonce, plaintext, aad = new Uint8Array(0)) => {
  const encrypting = await aesKey(key, 'encrypt');
  if (nonce.length !== 12) fail('aes/nonce-length');
  const params = {
    name: 'AES-GCM',
    iv: nonce,
    additionalData: aad,
    tagLength: 128,
  };
  return new Uint8Array(await subtle().encrypt(params, encrypting, plaintext));
};

const aesOpen = async (key, nonce, ciphertext, aad = new Uint8Array(0)) => {
  const decrypting = await aesKey(key, 'decrypt');
  if (nonce.length !== 12) fail('aes/nonce-length');
  try {
    const params = {
      name: 'AES-GCM',
      iv: nonce,
      additionalData: aad,
      tagLength: 128,
    };
    return new Uint8Array(
      await subtle().decrypt(params, decrypting, ciphertext),
    );
  } catch {
    return fail('aes/open');
  }
};

const probes = {
  secureContext: async () => globalThis.isSecureContext !== false,
  digest: async () => (await sha256(utf8('abc'))).length === 32,
  ed25519: async () => {
    const pair = await generateSigning();
    const message = utf8('probe');
    const signature = await signBytes(pair.privateKey, message);
    const valid = await verifyBytes(pair.publicKey, message, signature);
    const forged = await verifyBytes(pair.publicKey, utf8('x'), signature);
    return valid && !forged;
  },
  x25519: async () => {
    const a = await generateAgreement();
    const b = await generateAgreement();
    const ab = await deriveSecret(a.privateKey, b.publicKey);
    const ba = await deriveSecret(b.privateKey, a.publicKey);
    return hex(ab) === hex(ba);
  },
  hkdf: async () => {
    const salt = new Uint8Array(0);
    const ikm = new Uint8Array(32).fill(1);
    const info = utf8('probe');
    const fast = await hkdf(ikm, salt, info, 42);
    const prk = await hkdfExtract(salt, ikm);
    const slow = await hkdfExpand(prk, info, 42);
    return hex(fast) === hex(slow);
  },
  aesGcm: async () => {
    const key = randomBytes(32);
    const nonce = randomBytes(12);
    const plain = utf8('probe');
    const sealed = await aesSeal(key, nonce, plain);
    const opened = await aesOpen(key, nonce, sealed);
    return sealed.length === plain.length + 16 && hex(opened) === hex(plain);
  },
};

const checkSuite = async () => {
  const missing = [];
  for (const name in probes) {
    let ok;
    try {
      const result = await probes[name]();
      ok = result === true;
    } catch {
      ok = false;
    }
    if (!ok) missing.push(name);
  }
  return { supported: missing.length === 0, suite: SUITE, missing };
};

export { SUITE, ALG_ED25519, randomBytes, sha256, hash, hashBody };
export { isSmallOrder, isAgreementPublic, seedToPkcs8, importPrivate };
export { publicOf, generateSigning };
export { generateAgreement, signBytes, verifyBytes, sign, verify };
export { deriveSecret, hmac, hmacVerify, hkdfExtract, hkdfExpand, hkdf };
export { aesSeal, aesOpen, checkSuite };
