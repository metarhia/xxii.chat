type KeyKind = 'ed25519' | 'x25519';

interface KeyPair {
  privateKey: CryptoKey;
  publicKey: Uint8Array;
}

interface SuiteReport {
  supported: boolean;
  suite: string;
  missing: string[];
}

declare const SUITE: string;
declare const ALG_ED25519: number;

declare function randomBytes(length: number): Uint8Array;
declare function sha256(bytes: Uint8Array): Promise<Uint8Array>;
declare function hash(purpose: string, bytes: Uint8Array): Promise<Uint8Array>;
declare function hashBody(
  purpose: string,
  body: unknown,
  maxBytes?: number,
): Promise<Uint8Array>;
declare function isSmallOrder(publicKey: Uint8Array): boolean;
declare function seedToPkcs8(kind: KeyKind, seed: Uint8Array): Uint8Array;
declare function importPrivate(
  kind: KeyKind,
  pkcs8: Uint8Array,
  extractable?: boolean,
): Promise<CryptoKey>;
declare function exportPkcs8(privateKey: CryptoKey): Promise<Uint8Array>;
declare function publicOf(
  kind: KeyKind,
  pkcs8: Uint8Array,
): Promise<Uint8Array>;
declare function generateSigning(extractable?: boolean): Promise<KeyPair>;
declare function generateAgreement(extractable?: boolean): Promise<KeyPair>;
declare function signBytes(
  privateKey: CryptoKey,
  bytes: Uint8Array,
): Promise<Uint8Array>;
declare function verifyBytes(
  publicKey: Uint8Array,
  bytes: Uint8Array,
  signature: Uint8Array,
): Promise<boolean>;
declare function sign(
  privateKey: CryptoKey,
  purpose: string,
  body: unknown,
  maxBytes?: number,
): Promise<Uint8Array>;
declare function verify(
  publicKey: Uint8Array,
  purpose: string,
  body: unknown,
  signature: Uint8Array,
  maxBytes?: number,
): Promise<boolean>;
declare function importAgreementPublic(
  publicKey: Uint8Array,
): Promise<CryptoKey>;
declare function deriveSecret(
  privateKey: CryptoKey,
  publicKey: Uint8Array,
): Promise<Uint8Array>;
declare function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array>;
declare function hmacVerify(
  key: Uint8Array,
  data: Uint8Array,
  mac: Uint8Array,
): Promise<boolean>;
declare function hkdfExtract(
  salt: Uint8Array,
  ikm: Uint8Array,
): Promise<Uint8Array>;
declare function hkdfExpand(
  prk: Uint8Array,
  info: Uint8Array,
  length: number,
): Promise<Uint8Array>;
declare function hkdf(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  length: number,
): Promise<Uint8Array>;
declare function aesSeal(
  key: Uint8Array,
  nonce: Uint8Array,
  plaintext: Uint8Array,
  aad?: Uint8Array,
): Promise<Uint8Array>;
declare function aesOpen(
  key: Uint8Array,
  nonce: Uint8Array,
  ciphertext: Uint8Array,
  aad?: Uint8Array,
): Promise<Uint8Array>;
declare function checkSuite(): Promise<SuiteReport>;

export {
  KeyKind,
  KeyPair,
  SuiteReport,
  SUITE,
  ALG_ED25519,
  randomBytes,
  sha256,
  hash,
  hashBody,
  isSmallOrder,
  seedToPkcs8,
  importPrivate,
  exportPkcs8,
  publicOf,
  generateSigning,
  generateAgreement,
  signBytes,
  verifyBytes,
  sign,
  verify,
  importAgreementPublic,
  deriveSecret,
  hmac,
  hmacVerify,
  hkdfExtract,
  hkdfExpand,
  hkdf,
  aesSeal,
  aesOpen,
  checkSuite,
};
