import type { Entry } from './checkpoint.js';
import type { DirectKeys } from './direct-key-service.js';
import type { DeliveryState } from './direct-delivery.js';
import type { Keyring } from './keyring.js';
import type { MembershipCache } from './membership-cache.js';
import type { MembershipStore } from './membership-store.js';
import type { MembershipSync } from './membership-sync.js';
import type { RuntimeKeys } from './device-keys.js';
import type { PersonalPeers } from './personal-peers.js';
import type { PersonalSync } from './personal-sync.js';
import type { ProtectedTransport } from './protected-relay.js';
import type { EnvelopeQueue, FileStore } from './protected-storage.js';
import type {
  ChangeEvent,
  DomainCheck,
  ReplicaLike,
  ScopeStore,
} from './scope-store.js';

interface DirectSessionOptions {
  conversation: string;
  personId: string;
  userId: string;
  deviceId: string;
  runtime: RuntimeKeys;
  keyring: Keyring;
  files: FileStore;
  replica: ReplicaLike;
  members: () => Promise<MembershipStore>;
  peers: MembershipCache;
  validate: DomainCheck;
  transport: ProtectedTransport;
  isStarter?: () => boolean;
  report?: (error: Error) => void;
  notify?: (conversation: string) => void;
  onChanged?: (event: ChangeEvent & { conversation: string }) => void;
  timers?: {
    set(task: () => void, delay: number): unknown;
    clear(id: unknown): void;
  };
  now?: () => number;
  send?: (deviceId: string, text: string) => Promise<boolean> | boolean;
}

interface DirectSession {
  scope: string;
  conversation: string;
  personId: string;
  store: ScopeStore;
  keys: DirectKeys;
  queue: EnvelopeQueue;
  signal: AbortSignal;
  sync: PersonalSync | null;
  peerSync: MembershipSync;
  mesh: PersonalPeers;
  changed(): Promise<void>;
  checkpointTarget(revoking: string): {
    scope: string;
    entries: Entry[];
    publish(eventId: string, entries: Entry[]): Promise<void>;
  };
  open(): Promise<void>;
  close(): Promise<void>;
  receipts(opIds: string[]): Record<string, DeliveryState>;
  markRead(opIds: string[]): Promise<void>;
  isBlocked(): boolean;
  lookup(deviceId: string): Promise<{ perms: string[] } | null>;
  flush(): Promise<void>;
}

declare function createDirectSession(
  options: DirectSessionOptions,
): Promise<DirectSession>;

export { DirectSessionOptions, DirectSession, createDirectSession };
