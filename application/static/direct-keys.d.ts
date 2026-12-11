import type { Keyring, KeyRef } from './keyring.js';
import type { MembershipState } from './membership.js';
import type {
  EnvelopeSender,
  LocalDevice,
  ResolveStore,
  Rotation,
} from './key-envelopes.js';

interface DirectOptions {
  scope: string;
  own: MembershipState;
  peer: MembershipState;
  keyring: Keyring;
  explicit?: boolean;
  distribution?: boolean;
  canCreate?: boolean;
  mode?: 'open' | 'limited' | 'blocked';
}

interface Distributed {
  envelopes: Array<{ text: string; recipient: string }>;
  rotated: { ref: KeyRef; reason: Rotation['reason'] } | null;
}

declare function peerOf(scope: string, userId: string): string;
declare function distributeDirect(
  options: DirectOptions & { sender: EnvelopeSender },
): Promise<{ issued: Distributed; relayed: Distributed }>;
declare function acceptDirect(options: {
  text: string;
  local: LocalDevice;
  resolve: ResolveStore;
  keyring: Keyring;
}): ReturnType<typeof import('./key-envelopes.js').acceptEnvelope>;

export {
  DirectOptions,
  Distributed,
  peerOf,
  distributeDirect,
  acceptDirect,
};
