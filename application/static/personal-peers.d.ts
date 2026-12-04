import type { MembershipSync } from './membership-sync.js';
import type { MembershipStore } from './membership-store.js';
import type { PersonalKeys } from './personal-keys.js';
import type { ScopeStore } from './scope-store.js';
import type { EnvelopeQueue } from './protected-storage.js';

interface PeerState {
  deviceId: string;
  cursor: number;
  behind: number;
  last: string;
}

interface PeerSide {
  members: () => Promise<MembershipStore>;
  membership: MembershipSync;
  push: boolean;
}

interface PersonalPeersOptions {
  store: ScopeStore;
  keys: Pick<PersonalKeys, 'accept' | 'state'>;
  queue: EnvelopeQueue;
  membership: MembershipSync;
  members: () => Promise<MembershipStore>;
  send: (deviceId: string, text: string) => Promise<boolean> | boolean;
  onData?: (info: { keys: boolean }) => void;
  onDenied?: (deviceId: string) => void;
  initial?: 'replay' | 'snapshot';
  tag?: string | null;
  names?: string[];
  serving?: string[];
  lookup?: (deviceId: string) => Promise<{
    perms: string[];
    side: PeerSide;
  } | null>;
  onBehind?: (info: { deviceId: string; horizon: number }) => void;
  report?: (error: Error) => void;
  now?: () => number;
  timers?: {
    set(task: () => void, delay: number): unknown;
    clear(id: unknown): void;
  };
}

interface PersonalPeers {
  attach(deviceId: string): Promise<boolean>;
  detach(deviceId: string): void;
  receive(deviceId: string, text: string): Promise<boolean>;
  announce(): Promise<void>;
  recheck(): Promise<void>;
  close(): void;
  state(): PeerState[];
}

declare const PREFIX: string;
declare function sourceOf(deviceId: string): string;
declare function createPersonalPeers(
  options: PersonalPeersOptions,
): PersonalPeers;

export {
  PeerState,
  PeerSide,
  PersonalPeersOptions,
  PersonalPeers,
  PREFIX,
  sourceOf,
  createPersonalPeers,
};
