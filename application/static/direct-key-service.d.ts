import type { KeyRef, Keyring } from './keyring.js';
import type { MembershipStore } from './membership-store.js';
import type { RuntimeKeys } from './identity-storage.js';
import type { EnvelopeQueue } from './protected-storage.js';
import type { EnvelopeResult } from './personal-keys.js';

interface DirectKeysOptions {
  scope: string;
  userId: string;
  deviceId: string;
  runtime: RuntimeKeys;
  keyring: Keyring;
  members: () => Promise<MembershipStore>;
  peerMembers: () => Promise<MembershipStore | null>;
  queue: EnvelopeQueue;
  isStarter?: () => boolean;
}

interface DirectKeys {
  scope: string;
  personId: string;
  refresh(force?: boolean): Promise<{
    rotated: { ref: KeyRef; reason: string } | null;
    envelopes: number;
  }>;
  accept(
    items: Array<{ seq: number; text: string }>,
  ): Promise<EnvelopeResult[]>;
  latest(): KeyRef | null;
  state(): { keys: number; epoch: number | null; peerEpoch: number | null };
}

declare function createDirectKeys(options: DirectKeysOptions): DirectKeys;

export { DirectKeysOptions, DirectKeys, createDirectKeys };
