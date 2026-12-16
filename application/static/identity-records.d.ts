import type { KeyPair } from './suite.js';

type DeviceKind = 'desktop' | 'mobile' | 'tablet' | 'server';

interface DeviceBody {
  v: number;
  deviceId: string;
  sign: string;
  enc: string;
  name: string;
  kind: DeviceKind;
}

interface DeviceRecord extends DeviceBody {
  sig: string;
}

interface RecoveryField {
  sign: string;
  enc: string | null;
  serial: number;
}

interface GenesisBody {
  v: number;
  suite: string;
  created: number;
  device: DeviceBody;
  recovery: RecoveryField | null;
  nonce: string;
}

interface GenesisRecord extends GenesisBody {
  sig: string;
}

interface DeviceEntry {
  deviceId: string;
  descriptor: DeviceBody;
  perms: string[];
  since: number;
}

interface MembershipState {
  userId: string;
  gen: number;
  seq: number;
  head: string;
  admin: string;
  devices: Map<string, DeviceEntry>;
  revoked: Set<string>;
  recovery: RecoveryField | null;
  epoch: number;
  usedAdmissions: Set<string>;
  usedTransfers: Set<string>;
}

interface DeviceInput {
  signPublic: Uint8Array;
  encPublic: Uint8Array;
  name: string;
  kind: DeviceKind;
}

interface GenesisOptions {
  device: DeviceBody;
  signPrivate: CryptoKey;
  recovery?: { sign: Uint8Array; enc: Uint8Array | null } | null;
  created?: number;
  nonce?: Uint8Array;
}

interface EncChallenge {
  secret: Uint8Array;
  enc: Uint8Array;
  ct: Uint8Array;
}

declare const VERSION: number;
declare const DESCRIPTOR_MAX_BYTES: number;
declare const GENESIS_MAX_BYTES: number;
declare const DEVICE_KINDS: DeviceKind[];
declare const INTERACTIVE_PERMS: string[];
declare function bodyOf(
  record: Record<string, unknown>,
): Record<string, unknown>;

declare function describeDevice(input: DeviceInput): Promise<DeviceBody>;
declare function signDescriptor(
  body: DeviceBody,
  signPrivate: CryptoKey,
): Promise<DeviceRecord>;
declare function readDescriptor(
  input: string | Uint8Array | object,
): Promise<{ record: DeviceRecord; body: DeviceBody; deviceId: string }>;
declare function toRecord(
  input: string | Uint8Array | object,
  maxBytes: number,
): object;
declare function checkPublicKey(text: string, label: string): void;
declare function createGenesis(options: GenesisOptions): Promise<{
  text: string;
  record: GenesisRecord;
  userId: string;
}>;
declare function readGenesis(input: string | Uint8Array | object): Promise<{
  record: GenesisRecord;
  body: GenesisBody;
  userId: string;
  device: DeviceBody;
  state: MembershipState;
}>;
declare function challengeEnc(
  encPublic: Uint8Array,
  binding: Uint8Array,
): Promise<EncChallenge>;
declare function answerEnc(
  encKeys: KeyPair,
  binding: Uint8Array,
  challenge: { enc: Uint8Array; ct: Uint8Array },
): Promise<Uint8Array>;
declare function proveEncPossession(encKeys: KeyPair): Promise<void>;

export {
  DeviceKind,
  DeviceBody,
  DeviceRecord,
  RecoveryField,
  GenesisBody,
  GenesisRecord,
  DeviceEntry,
  MembershipState,
  DeviceInput,
  GenesisOptions,
  EncChallenge,
  VERSION,
  DESCRIPTOR_MAX_BYTES,
  GENESIS_MAX_BYTES,
  DEVICE_KINDS,
  INTERACTIVE_PERMS,
  toRecord,
  checkPublicKey,
  bodyOf,
  describeDevice,
  signDescriptor,
  readDescriptor,
  createGenesis,
  readGenesis,
  challengeEnc,
  answerEnc,
  proveEncPossession,
};
