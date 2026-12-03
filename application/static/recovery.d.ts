import type { MembershipState, Created } from './membership.js';
import type { RecoveryKeys, RecoveryPayload } from './recovery-keys.js';
import type { KeyPair } from './suite.js';
import type { DeviceRecord } from './identity-records.js';

interface RehearsalReport {
  fingerprint: string;
  registered: boolean;
  matchesSign: boolean;
  matchesEnc: boolean;
  serial: number | null;
}

interface RecoverOptions {
  state: MembershipState;
  gen: number;
  keys: RecoveryKeys;
  device: {
    record: DeviceRecord;
    signPrivate: CryptoKey;
    encKeys: KeyPair;
  };
  perms: string[];
  keep?: string[];
  recovery: RecoveryPayload | null;
  epoch?: number;
  time?: number;
}

interface ArchiveKey {
  scope: string;
  epoch: number;
  key: Uint8Array;
}

interface ArchiveOptions {
  userId: string;
  deviceId: string;
  signPrivate: CryptoKey;
  recoveryEnc: Uint8Array;
  epoch: number;
  keys: ArchiveKey[];
}

interface OpenedArchive {
  epoch: number;
  device: string;
  keys: ArchiveKey[];
}

interface RecoveryStatus {
  registered: boolean;
  warning: 'no-recovery-credential' | null;
  authority: boolean;
  historyKeys: boolean;
  archives: number;
  replicas: number;
  historyUsable: boolean;
}

declare const PACKAGE_VERSION: number;
declare const PACKAGE_LABEL: string;

declare function fingerprintOf(signPublic: Uint8Array): Promise<string>;
declare function exportPackage(secret: Uint8Array): Promise<string>;
declare function importPackage(text: string): Promise<Uint8Array>;
declare function rehearse(
  packageText: string,
  state: MembershipState,
): Promise<RehearsalReport>;
declare function createRecover(options: RecoverOptions): Promise<Created>;
declare function createKeyArchive(options: ArchiveOptions): Promise<string>;
declare function readArchive(
  text: string,
  state: MembershipState,
): Promise<Record<string, unknown>>;
declare function openKeyArchive(
  text: string,
  encKeys: KeyPair,
  state: MembershipState,
): Promise<OpenedArchive>;
declare function recoveryStatus(
  state: MembershipState,
  info?: { archives?: number; replicas?: number },
): RecoveryStatus;

export {
  RehearsalReport,
  RecoverOptions,
  ArchiveKey,
  ArchiveOptions,
  OpenedArchive,
  RecoveryStatus,
  PACKAGE_VERSION,
  PACKAGE_LABEL,
  fingerprintOf,
  exportPackage,
  importPackage,
  rehearse,
  createRecover,
  createKeyArchive,
  readArchive,
  openKeyArchive,
  recoveryStatus,
};
