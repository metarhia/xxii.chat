import type { Storage } from 'globalstorage';
import type { AccountSource } from './account-storage.js';

interface RuntimeKeys {
  deviceId: string;
  readonly signPrivate: CryptoKey;
  signPublic: Uint8Array;
  readonly encPrivate: CryptoKey;
  encPublic: Uint8Array;
}

interface IdentityEnv {
  storage: Storage;
  locks: Pick<LockManager, 'request'>;
  persist?: () => Promise<boolean>;
  account?: AccountSource;
}

type GenesisMaker = (keys: RuntimeKeys) => Promise<string>;

type PersistResult = 'granted' | 'denied' | 'unsupported' | 'error';

interface OpenedIdentity {
  keys: RuntimeKeys;
  createdAt: number;
  isNew: boolean;
  persisted: PersistResult;
  genesisText: string;
  userId: string;
  enrollment: Enrollment | null;
}

interface Enrollment {
  userId: string;
  genesis: string;
  policy: 'merge' | 'replace';
  id: string;
  from: string;
  at: number;
}

declare function openIdentity(
  env: IdentityEnv,
  make: GenesisMaker,
): Promise<OpenedIdentity>;
declare function resetIdentity(
  env: IdentityEnv,
  make: GenesisMaker,
): Promise<OpenedIdentity>;
declare function saveEnrollment(
  env: IdentityEnv,
  fields: Omit<Enrollment, 'at'>,
): Promise<Enrollment>;
export {
  RuntimeKeys,
  IdentityEnv,
  PersistResult,
  Enrollment,
  OpenedIdentity,
  GenesisMaker,
  openIdentity,
  resetIdentity,
  saveEnrollment,
};
