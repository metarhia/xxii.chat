import type { RuntimeKeys, BuiltKeyset, KeysetOptions } from './device-keys.js';

interface IdentityStore {
  read(path: string): Promise<Uint8Array | null>;
  write(path: string, bytes: Uint8Array): Promise<void>;
  remove(path: string): Promise<void>;
  list(path: string): Promise<string[]>;
}

interface IdentityLocks {
  request<T>(
    name: string,
    options: { mode: 'exclusive' | 'shared' },
    run: () => Promise<T>,
  ): Promise<T>;
}

interface IdentityEnv {
  store: IdentityStore;
  locks: IdentityLocks;
  persist?: () => Promise<boolean>;
  now?: () => number;
  create?: (options: KeysetOptions) => Promise<BuiltKeyset>;
}

type GenesisMaker = (keys: RuntimeKeys) => Promise<string>;

type PersistResult = 'granted' | 'denied' | 'unsupported' | 'error';

interface OpenedIdentity {
  keys: RuntimeKeys;
  seq: number;
  createdAt: number;
  isNew: boolean;
  persisted: PersistResult;
  genesisText: string | null;
  userId: string;
  enrollment: Enrollment | null;
}

interface Enrollment {
  v: number;
  userId: string;
  genesis: string;
  policy: 'merge' | 'replace';
  id: string;
  from: string;
  at: number;
  mark: string;
}

type StorageStatus =
  | 'fresh'
  | 'complete'
  | 'recoverable'
  | 'retired'
  | 'lost'
  | 'corrupt';

interface StorageReport {
  status: StorageStatus;
  reason: string;
  deviceId: string;
}

interface IdentityError extends Error {
  code: string;
  reason: string;
}

declare const VERSION: number;
declare const IDENTITY_DIRECTORY: string;
declare const IDENTITY_LOCK: string;
declare const SLOT_FILES: { a: string; b: string };
declare const COMMIT_FILE: string;
declare const METADATA_FILE: string;
declare const GENESIS_FILE: string;
declare const ENROLLMENT_FILE: string;
declare const RETIRED_DIRECTORY: string;
declare const KEYRING_DIRECTORY: string;

declare function deny(code: string, reason: string, cause?: unknown): never;
declare function withIdentityLock<T>(
  env: IdentityEnv,
  run: () => Promise<T>,
  mode?: 'exclusive' | 'shared',
): Promise<T>;
declare function openIdentity(
  env: IdentityEnv,
  make?: GenesisMaker,
): Promise<OpenedIdentity>;
declare function saveGenesis(env: IdentityEnv, text: string): Promise<string>;
declare function saveEnrollment(
  env: IdentityEnv,
  fields: {
    userId: string;
    genesis: string;
    policy: 'merge' | 'replace';
    id: string;
    from: string;
  },
): Promise<Enrollment>;
declare function rewriteKeyset(env: IdentityEnv): Promise<number>;
declare function resetIdentity(
  env: IdentityEnv,
  make?: GenesisMaker,
): Promise<OpenedIdentity>;
declare function inspectIdentity(env: IdentityEnv): Promise<StorageReport>;
declare function retiredIds(env: IdentityEnv): Promise<string[]>;

export {
  IdentityStore,
  IdentityLocks,
  IdentityEnv,
  GenesisMaker,
  PersistResult,
  OpenedIdentity,
  Enrollment,
  StorageStatus,
  StorageReport,
  IdentityError,
  VERSION,
  IDENTITY_DIRECTORY,
  IDENTITY_LOCK,
  SLOT_FILES,
  COMMIT_FILE,
  METADATA_FILE,
  GENESIS_FILE,
  ENROLLMENT_FILE,
  RETIRED_DIRECTORY,
  KEYRING_DIRECTORY,
  deny,
  withIdentityLock,
  openIdentity,
  saveGenesis,
  saveEnrollment,
  rewriteKeyset,
  resetIdentity,
  inspectIdentity,
  retiredIds,
};
