import type { DeliveryState } from './direct-delivery.js';
import type { DirectSession } from './direct-session.js';
import type { IdentityService } from './identity.js';
import type { Keyring } from './keyring.js';
import type { MembershipCache } from './membership-cache.js';
import type { MembershipStore } from './membership-store.js';
import type { PersonalFiles } from './personal-service.js';
import type { LockManager } from './protected-storage.js';
import type { ProtectedTransport } from './protected-relay.js';
import type { RuntimeKeys } from './device-keys.js';
import type { StateFiles } from './protected-storage.js';
import type { ChangeEvent, DomainCheck, ReplicaLike } from './scope-store.js';

type DirectState =
  | 'off'
  | 'starting'
  | 'ready'
  | 'unavailable'
  | 'no-access'
  | 'failed';

type ConversationState = 'incoming' | 'requested' | 'open';

interface ConversationView {
  conversation: string;
  peer: string;
  state: ConversationState;
  sent: boolean;
  keys: number;
  sync: string;
  code: string;
  queued: number;
  outbox: Record<string, number> | null;
  blocked: boolean;
}

interface DirectView {
  state: DirectState;
  code: string;
  userId?: string;
  deviceId?: string;
  conversations?: ConversationView[];
  last?: string;
}

interface Target {
  conversation?: string;
  peer?: string;
  expected?: { userId: string; deviceId: string };
}

interface Committed {
  opId: string;
  ctr: number;
  state: 'committed';
}

interface DirectApi {
  state(): Promise<DirectView>;
  list(): Promise<ConversationView[]>;
  request(args: { peer: string }): Promise<ConversationView>;
  accept(args: Target): Promise<ConversationView>;
  decline(args: Target): Promise<{ conversation: string }>;
  block(args: Target): Promise<ConversationView>;
  unblock(args: Target): Promise<ConversationView>;
  query(
    args: Target & {
      entity?: string;
      target?: string;
      targets?: string[];
      limit?: number;
      after?: string;
    },
  ): Promise<{
    items: Array<{ id: string; value: unknown }>;
    next: string | null;
  }>;
  mutate(
    args: Target & {
      entity: string;
      target: string;
      fields: Record<string, unknown>;
    },
  ): Promise<Committed>;
  post(
    args: Target & { id: string; fields: Record<string, unknown> },
  ): Promise<Committed>;
  edit(
    args: Target & { id: string; fields: Record<string, unknown> },
  ): Promise<Committed>;
  remove(args: Target & { id: string; deleted?: number }): Promise<Committed>;
  delivery(
    args: Target & { opIds: string[] },
  ): Promise<Record<string, DeliveryState>>;
  read(args: Target & { opIds: string[] }): Promise<{ count: number }>;
}

interface DirectServiceOptions {
  identity: Pick<
    IdentityService,
    'start' | 'snapshot' | 'use' | 'useMembership'
  > & {
    api: {
      identity(): Promise<{
        userId: string;
        deviceId: string;
        genesis: string;
      }>;
    };
  };
  locks: LockManager;
  files: () => PersonalFiles;
  openReplica: (conversation: string, userId: string) => Promise<ReplicaLike>;
  validate?: DomainCheck;
  isBlocked?: (peer: string, userId: string) => boolean;
  broadcast?: (name: string, data: unknown) => void;
  report?: (error: Error) => void;
  transport?: ProtectedTransport | null;
  sendPeer?: (deviceId: string, text: string) => Promise<boolean> | boolean;
  now?: () => number;
  timers?: {
    set(task: () => void, delay: number): unknown;
    clear(id: unknown): void;
  };
}

interface ActiveDirect {
  userId: string;
  deviceId: string;
  genesisText: string;
  genesis: Map<string, string>;
  runtime: RuntimeKeys;
  keyring: Keyring;
  members: () => Promise<MembershipStore>;
  files: unknown;
  state: StateFiles;
  peers: MembershipCache;
  table: Map<string, { conversation: string; personId: string; state: string }>;
  sessions: Map<string, DirectSession>;
  last: string;
  release: () => void;
  off?: (() => boolean) | undefined;
}

interface DirectService {
  api: DirectApi;
  start(): Promise<void>;
  stop(): Promise<void>;
  restart(): Promise<void>;
  membershipChanged(): Promise<void>;
  blocksChanged(): Promise<void>;
  reconnected(): Promise<void>;
  syncConversations(): Promise<number>;
  present(personId: string, client: AdmissionClient): Promise<boolean>;
  devices(list: string[]): Promise<void>;
  frame(deviceId: string, text: string): Promise<boolean>;
  state(): DirectView;
  active(): ActiveDirect | null;
}

interface AdmissionClient {
  load(unit: 'protected'): Promise<void>;
  api: {
    protected: {
      admit(args: {
        request: string;
        accept: string;
        from: { genesis: string; events: string[] };
        to: { genesis: string; events: string[] };
      }): Promise<{ status: string }>;
    };
  };
}

declare const LOCK_PREFIX: string;

declare function createDirectService(
  options: DirectServiceOptions,
): DirectService;

export {
  DirectState,
  ConversationState,
  ConversationView,
  DirectView,
  DirectApi,
  DirectServiceOptions,
  ActiveDirect,
  DirectService,
  LOCK_PREFIX,
  createDirectService,
};
export type { ChangeEvent };
