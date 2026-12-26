import type { AccountKey, Seal } from './account-keys.js';

type DeviceKind = 'full' | 'storage';
type AccountAction =
  'genesis' | 'add' | 'remove' | 'admin' | 'recovery' | 'recover';

interface AccountDevice {
  v: number;
  deviceId: string;
  sign: string;
  enc: string;
  name: string;
  kind: DeviceKind;
}

interface RecoveryKeys {
  sign: string;
  enc: string;
}

interface AccountEvent {
  v: number;
  userId?: string;
  prev?: string;
  action: AccountAction;
  issuer: string;
  device?: AccountDevice;
  recovery?: RecoveryKeys;
  key?: AccountKey;
  pop?: string;
  seal?: Seal;
  deviceId?: string;
  to?: string;
  keep?: string[];
  sig: string;
}

interface DeviceEntry {
  deviceId: string;
  kind: DeviceKind;
  sign: string;
  enc: string;
  name: string;
  added: number;
  removed: number;
}

interface AccountState {
  userId: string;
  seq: number;
  head: string;
  number: number;
  public: string;
  admin: string;
  recovery: RecoveryKeys;
  devices: DeviceEntry[];
}

interface Applied {
  state: AccountState;
  eventId: string;
}

interface Created extends Applied {
  text: string;
}

interface Signer {
  state: AccountState;
  issuer: string;
  signPrivate: CryptoKey;
}

declare const VERSION: number;
declare const EVENT_MAX_BYTES: number;
declare const MAX_DEVICES: number;

declare function readEvent(
  input: string | Uint8Array | AccountEvent,
): Promise<{ record: AccountEvent; body: object; eventId: string }>;
declare function eventIdOf(input: string | AccountEvent): Promise<string>;
declare function startState(text: string, period?: number): Promise<Applied>;
declare function applyEvent(
  state: AccountState,
  text: string,
  period?: number,
): Promise<Applied>;
declare function verifyIssuer(
  state: AccountState,
  text: string,
  prev: string,
): Promise<{ record: AccountEvent; eventId: string }>;
declare function replay(
  texts: string[],
  periods?: number[],
  from?: AccountState | null,
): Promise<AccountState>;
declare function deviceOf(
  state: AccountState,
  deviceId: string,
): DeviceEntry | null;
/** A device of the list that was not removed. */
declare function isPresent(device: DeviceEntry | null): boolean;
declare function isFullAt(
  state: AccountState,
  deviceId: string,
  period: number,
): boolean;
declare function fullDevices(state: AccountState): string[];
/**
 * The pop of `add` and `recover` signs the hash of the whole descriptor;
 * the pop of `admin` names only the device.
 */
declare function signPop(options: {
  userId: string;
  action: 'add' | 'admin' | 'recover';
  device?: AccountDevice;
  deviceId?: string;
  signPrivate: CryptoKey;
}): Promise<string>;
/** `account/pop` unless `pop` is the device's pop for the action. */
declare function verifyPop(
  record: { userId: string; action: string; pop: string },
  device: { deviceId: string; sign: string } & Partial<AccountDevice>,
): Promise<void>;
declare function createGenesis(options: {
  device: AccountDevice;
  signPrivate: CryptoKey;
  recovery: RecoveryKeys;
}): Promise<Created & { seed: Uint8Array }>;
declare function createAdd(
  options: Signer & { device: AccountDevice; pop: string; seed: Uint8Array },
): Promise<Created>;
declare function createRemove(
  options: Signer & { deviceId: string; seed?: Uint8Array | null },
): Promise<Created & { seed: Uint8Array | null }>;
declare function createAdmin(
  options: Signer & { to: string; pop: string },
): Promise<Created>;
declare function createRecovery(
  options: Signer & { recovery: RecoveryKeys; seed: Uint8Array },
): Promise<Created & { seed: Uint8Array }>;
declare function createRecover(options: {
  state: AccountState;
  recoveryPrivate: CryptoKey;
  device: AccountDevice;
  pop: string;
  keep: string[];
  recovery: RecoveryKeys;
  seed: Uint8Array;
}): Promise<Created & { seed: Uint8Array }>;

export {
  DeviceKind,
  AccountAction,
  AccountDevice,
  RecoveryKeys,
  AccountEvent,
  DeviceEntry,
  AccountState,
  Applied,
  Created,
  VERSION,
  EVENT_MAX_BYTES,
  MAX_DEVICES,
  readEvent,
  eventIdOf,
  startState,
  applyEvent,
  verifyIssuer,
  replay,
  deviceOf,
  isPresent,
  isFullAt,
  fullDevices,
  verifyPop,
  signPop,
  createGenesis,
  createAdd,
  createRemove,
  createAdmin,
  createRecovery,
  createRecover,
};
