import type { KeyPair } from './suite.js';

interface HpkeContext {
  suite: Uint8Array;
  key: Uint8Array;
  baseNonce: Uint8Array;
  exporterSecret: Uint8Array;
  seq: number;
}

interface HpkeIds {
  aeadId: number;
  keyLength: number;
}

interface HpkeSetup {
  enc: Uint8Array;
  sharedSecret: Uint8Array;
  context: HpkeContext;
}

interface DerivedKeyPair extends KeyPair {
  seed: Uint8Array;
}

declare const KEM_ID: number;
declare const KDF_ID: number;
declare const AEAD_ID: number;
declare const TAG_LENGTH: number;

declare function setupBaseS(
  recipientPublic: Uint8Array,
  info: Uint8Array,
): Promise<{ enc: Uint8Array; context: HpkeContext }>;
declare function setupBaseR(
  enc: Uint8Array,
  recipient: KeyPair,
  info: Uint8Array,
): Promise<HpkeContext>;
declare function seal(
  context: HpkeContext,
  aad: Uint8Array,
  plaintext: Uint8Array,
): Promise<Uint8Array>;
declare function open(
  context: HpkeContext,
  aad: Uint8Array,
  ciphertext: Uint8Array,
): Promise<Uint8Array>;
declare function exportSecret(
  context: HpkeContext,
  exporterContext: Uint8Array,
  length: number,
): Promise<Uint8Array>;
declare function sealBase(
  recipientPublic: Uint8Array,
  info: Uint8Array,
  aad: Uint8Array,
  plaintext: Uint8Array,
): Promise<{ enc: Uint8Array; ct: Uint8Array }>;
declare function openBase(
  enc: Uint8Array,
  recipient: KeyPair,
  info: Uint8Array,
  aad: Uint8Array,
  ciphertext: Uint8Array,
): Promise<Uint8Array>;
declare function deriveKeyPair(ikm: Uint8Array): Promise<DerivedKeyPair>;
declare function keyPairFromSeed(seed: Uint8Array): Promise<KeyPair>;
declare function setupBaseSForTest(
  recipientPublic: Uint8Array,
  info: Uint8Array,
  seed: Uint8Array,
  ids: HpkeIds,
): Promise<HpkeSetup>;
declare function setupBaseRForTest(
  enc: Uint8Array,
  recipient: KeyPair,
  info: Uint8Array,
  ids: HpkeIds,
): Promise<{ sharedSecret: Uint8Array; context: HpkeContext }>;

export {
  HpkeContext,
  HpkeIds,
  HpkeSetup,
  DerivedKeyPair,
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
