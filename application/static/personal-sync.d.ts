import type { StateFiles } from './protected-storage.js';
import type { MembershipSync } from './membership-sync.js';
import type { PersonalKeys } from './personal-keys.js';
import type { ScopeStore } from './scope-store.js';
import type { ProtectedTransport } from './protected-relay.js';
import type { EnvelopeQueue } from './protected-storage.js';

type SyncState =
  | 'idle'
  | 'syncing'
  | 'offline'
  | 'peer-only'
  | 'blocked'
  | 'failed';

interface SyncStatus {
  state: SyncState;
  code: string;
  at: number;
}

interface PersonalSyncOptions {
  store: ScopeStore;
  keys: Pick<PersonalKeys, 'refresh' | 'accept' | 'state'>;
  queue: EnvelopeQueue;
  transport: ProtectedTransport;
  membership?: MembershipSync | null;
  state?: StateFiles | null;
  extra?: (() => Promise<void>) | null;
  isAcking?: boolean;
  now?: () => number;
  report?: (error: Error) => void;
  notify?: (status: SyncStatus) => void;
  timers?: {
    set(task: () => void, delay: number): unknown;
    clear(id: unknown): void;
  };
}

interface PersonalSync {
  start(): Promise<void>;
  stop(): Promise<void>;
  kick(): Promise<void>;
  reconnected(): Promise<void>;
  state(): SyncStatus & { failures: number; envelopeCursor: number; source?: string };
}

declare const SERVER: string;

declare function createPersonalSync(options: PersonalSyncOptions): PersonalSync;

export {
  SyncState,
  SyncStatus,
  PersonalSyncOptions,
  PersonalSync,
  SERVER,
  createPersonalSync,
};
