import type { KeyPair } from './suite.js';

type Seal = [enc: string, ct: string];
type DeviceSeal = [deviceId: string, enc: string, ct: string];

interface AccountKey {
  number: number;
  public: string;
  seals: DeviceSeal[];
  recovery: Seal;
  prior: Seal | null;
}

interface KeyTarget {
  deviceId: string;
  enc: string;
}

interface MakeKeyOptions {
  userId: string;
  number: number;
  devices: KeyTarget[];
  recovery: string;
  priorSeed: Uint8Array | null;
}

declare const MAX_DEVICES: number;

declare function makeKey(
  options: MakeKeyOptions,
): Promise<{ key: AccountKey; seed: Uint8Array }>;
declare function sealSeedFor(
  userId: string,
  number: number,
  to: string,
  enc: string,
  seed: Uint8Array,
): Promise<Seal>;
declare function checkKey(
  key: unknown,
  options: { number: number; devices: string[] },
): asserts key is AccountKey;
declare function openKey(
  key: AccountKey,
  options: { userId: string; deviceId: string; keys: KeyPair },
): Promise<Uint8Array>;
declare function openRecovery(
  key: AccountKey,
  options: { userId: string; keys: KeyPair },
): Promise<Uint8Array>;
declare function openPrior(
  key: AccountKey,
  options: { userId: string; seed: Uint8Array; priorPublic: string },
): Promise<Uint8Array>;
declare function publicOfSeed(seed: Uint8Array): Promise<string>;
declare function pairOfSeed(seed: Uint8Array): Promise<KeyPair>;
declare function personalKey(
  seed: Uint8Array,
  userId: string,
  number: number,
): Promise<Uint8Array>;
declare function nameKey(seed: Uint8Array, userId: string): Promise<Uint8Array>;
declare function nameOf(key: Uint8Array, clear: string): Promise<string>;
/** The text of a public key that a seed can be sealed for. */
declare function isPublicText(text: unknown): boolean;
declare function isSeal(pair: unknown): pair is Seal;

export {
  Seal,
  DeviceSeal,
  AccountKey,
  KeyTarget,
  MakeKeyOptions,
  MAX_DEVICES,
  makeKey,
  sealSeedFor,
  checkKey,
  openKey,
  openRecovery,
  openPrior,
  publicOfSeed,
  pairOfSeed,
  personalKey,
  nameKey,
  nameOf,
  isPublicText,
  isSeal,
};
