import type { Entry } from './checkpoint.js';
import type { Certification } from './certification.js';
import type { QuarantineStore } from './quarantine-store.js';
import type { MembershipSync } from './membership-sync.js';
import type { PersonalPeers } from './personal-peers.js';
import type { IdentityService } from './identity.js';
import type { FileStore, LockManager } from './protected-storage.js';
import type { Keyring } from './keyring.js';
import type { PersonalKeys } from './personal-keys.js';
import type { PersonalSync } from './personal-sync.js';
import type { ProtectedTransport } from './protected-relay.js';
import type { EnvelopeQueue } from './protected-storage.js';
import type { RuntimeKeys } from './device-keys.js';
import type {
  ChangeEvent,
  DomainCheck,
  Mutation,
  ReplicaLike,
  ScopeStore,
} from './scope-store.js';

type PersonalState =
  | 'off'
  | 'starting'
  | 'ready'
  | 'no-access'
  | 'unavailable'
  | 'failed';

interface PersonalView {
  state: PersonalState;
  code: string;
  scope?: string;
  userId?: string;
  deviceId?: string;
  cursor?: number;
  [name: string]: unknown;
}

interface PersonalBinding {
  scope: string;
  deviceId: string;
}

interface PersonalApi {
  state(): Promise<PersonalView>;
  query(args: {
    entity?: string;
    target?: string;
    limit?: number;
    after?: string;
    expected?: PersonalBinding;
  }): Promise<{
    items: Array<{ id: string; value: unknown }>;
    next?: string | null;
  }>;
  mutate(
    args: (Mutation | { batch: Mutation[] }) & { expected?: PersonalBinding },
  ): Promise<
    | { opId: string; ctr: number; state: 'committed' }
    | Array<{ opId: string; ctr: number; state: 'committed' }>
  >;
}

interface PersonalFiles {
  keys: FileStore;
  state: FileStore;
}

interface PersonalServiceOptions {
  identity: Pick<
    IdentityService,
    'start' | 'snapshot' | 'use' | 'useMembership'
  > & { api: { identity(): Promise<{ userId: string; deviceId: string }> } };
  locks: LockManager;
  files: () => PersonalFiles;
  openReplica: (userId: string) => Promise<ReplicaLike>;
  validate?: DomainCheck;
  broadcast?: (name: string, data: PersonalView | ChangeEvent) => void;
  report?: (error: Error) => void;
  transport?: ProtectedTransport | null;
  sendPeer?: (deviceId: string, text: string) => Promise<boolean> | boolean;
  onDenied?: (deviceId: string) => void;
  initialSync?: 'replay' | 'snapshot';
  isPaused?: (userId: string) => Promise<boolean>;
  now?: () => number;
  timers?: {
    set(task: () => void, delay: number): unknown;
    clear(id: unknown): void;
  };
}

interface ActivePersonal {
  lifetime: AbortController;
  paused: boolean;
  store: ScopeStore;
  keys: PersonalKeys;
  sync: PersonalSync | null;
  membership: MembershipSync;
  peers: PersonalPeers;
  queue: EnvelopeQueue;
  keyring: Keyring;
  runtime: RuntimeKeys;
  release: () => void;
  replica: ReplicaLike;
  certification: Certification;
  vault: QuarantineStore;
}

interface PersonalService {
  api: PersonalApi;
  start(): Promise<void>;
  setPaused(paused: boolean, expected?: PersonalBinding): Promise<void>;
  stop(): Promise<void>;
  restart(): Promise<void>;
  membershipChanged(): Promise<{
    rotated: { reason: string } | null;
    envelopes: number;
  }>;
  reconnected(): Promise<void | undefined>;
  fillMissing(
    mutation: Mutation,
    expected: PersonalBinding & { enrollment?: { id: string; from: string } },
    options?: { wholeRecord?: boolean },
  ): ReturnType<ScopeStore['fillMissing']>;
  checkpointTargets(): Promise<
    Array<{
      scope: string;
      entries: Entry[];
      publish(eventId: string, entries: Entry[]): Promise<void>;
    }>
  >;
  devices(list: string[]): Promise<void>;
  frame(deviceId: string, text: string): Promise<boolean>;
  state(): PersonalView;
  active(): ActivePersonal | null;
}

declare const LOCK_PREFIX: string;
declare const defaultValidate: DomainCheck;

declare function createPersonalService(
  options: PersonalServiceOptions,
): PersonalService;

export {
  PersonalState,
  PersonalView,
  PersonalBinding,
  PersonalApi,
  PersonalFiles,
  PersonalServiceOptions,
  ActivePersonal,
  PersonalService,
  LOCK_PREFIX,
  defaultValidate,
  createPersonalService,
};
