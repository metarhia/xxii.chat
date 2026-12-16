import type { Keyring, KeyRef } from './keyring.js';
import type { MembershipStore } from './membership-store.js';
import type { RuntimeKeys } from './identity-storage.js';
import type { EnvelopeQueue } from './protected-storage.js';

interface PersonalKeysOptions {
  userId: string;
  deviceId: string;
  runtime: RuntimeKeys;
  keyring: Keyring;
  members: () => Promise<MembershipStore>;
  queue: EnvelopeQueue;
  onAccepted?(): void;
}

interface EnvelopeResult {
  seq: number;
  status: 'accepted' | 'duplicate' | 'deferred' | 'rejected';
  code?: string;
}

interface PersonalKeys {
  scope: string;
  refresh(force?: boolean): Promise<{
    rotated: { ref: KeyRef; reason: string } | null;
    envelopes: number;
  }>;
  accept(
    items: Array<{ seq: number; text: string }>,
  ): Promise<EnvelopeResult[]>;
  latest(): KeyRef | null;
  state(): { keys: number; epoch: number | null };
}

declare function sharedView(
  keyring: Keyring,
  isAdmin: boolean,
  shared: Array<{ ref: KeyRef; tokens: string[] }>,
): Keyring;

declare function acceptEach(
  items: Array<{ seq: number; text: string }>,
  accept: (text: string) => Promise<{ isNew: boolean }>,
): Promise<EnvelopeResult[]>;

declare function createPersonalKeys(options: PersonalKeysOptions): PersonalKeys;

export {
  PersonalKeysOptions,
  EnvelopeResult,
  PersonalKeys,
  sharedView,
  acceptEach,
  createPersonalKeys,
};
