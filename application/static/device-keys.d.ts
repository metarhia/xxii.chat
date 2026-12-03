import type { KeyPair } from './suite.js';

interface KeyMaterial {
  publicKey: Uint8Array;
  pkcs8: Uint8Array;
}

interface DeviceKeys {
  sign: KeyMaterial;
  enc: KeyMaterial;
}

interface KeysetPair {
  pub: string;
  pkcs8: string;
}

interface KeysetBody {
  v: number;
  suite: string;
  seq: number;
  deviceId: string;
  sign: KeysetPair;
  enc: KeysetPair;
  createdAt: number;
}

interface KeysetRecord extends KeysetBody {
  check: string;
}

interface CheckedKeyset {
  record: KeysetRecord;
  deviceId: string;
  sign: KeyMaterial;
  enc: KeyMaterial;
}

interface BuiltKeyset {
  text: string;
  record: KeysetRecord;
  deviceId: string;
}

interface RuntimeKeys {
  deviceId: string;
  signPrivate: CryptoKey;
  signPublic: Uint8Array;
  encPrivate: CryptoKey;
  encPublic: Uint8Array;
}

interface KeysetOptions {
  seq?: number;
  createdAt?: number;
}

declare const KEYSET_VERSION: number;
declare const KEYSET_MAX_BYTES: number;

declare function checksumOf(body: KeysetBody): Promise<string>;
declare function checkKeyset(
  input: string | Uint8Array | object,
): Promise<CheckedKeyset>;
declare function buildKeyset(
  options: { keys: DeviceKeys } & KeysetOptions,
): Promise<BuiltKeyset>;
declare function generateKeys(): Promise<DeviceKeys>;
declare function importKeyset(checked: CheckedKeyset): Promise<RuntimeKeys>;
declare function wipeKeys(keys: DeviceKeys): void;
declare function createKeyset(options?: KeysetOptions): Promise<BuiltKeyset>;

export {
  KeyPair,
  KeyMaterial,
  DeviceKeys,
  KeysetPair,
  KeysetBody,
  KeysetRecord,
  CheckedKeyset,
  BuiltKeyset,
  RuntimeKeys,
  KeysetOptions,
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
