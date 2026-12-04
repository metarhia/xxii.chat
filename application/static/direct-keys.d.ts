import type { Keyring, KeyRef } from './keyring.js';
import type { MembershipState } from './membership.js';
import type {
  EnvelopeSender,
  LocalDevice,
  ResolveStore,
  Grant,
  Rotation,
} from './key-envelopes.js';

interface DirectPlan {
  rotate: Rotation | null;
  grants: Grant[];
}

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

declare function directScopeOf(userA: string, userB: string): string;
declare function peerOf(scope: string, userId: string): string;
declare function planDirect(
  options: DirectOptions & { self: string },
): { issue: DirectPlan; relay: DirectPlan };
declare function distributeDirect(
  options: DirectOptions & { sender: EnvelopeSender },
): Promise<{ issued: Distributed; relayed: Distributed }>;
declare function acceptDirect(options: {
  text: string;
  local: LocalDevice;
  resolve: ResolveStore;
  keyring: Keyring;
}): ReturnType<typeof import('./key-envelopes.js').acceptEnvelope>;
declare function reconcile(
  keyring: Keyring,
  scope: string,
  owner: string,
): { active: KeyRef | null; concurrent: KeyRef[] };

export {
  DirectPlan,
  DirectOptions,
  Distributed,
  directScopeOf,
  peerOf,
  planDirect,
  distributeDirect,
  acceptDirect,
  reconcile,
};
