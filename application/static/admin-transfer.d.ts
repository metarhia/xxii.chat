import type { MembershipStore } from './membership-store.js';
import type { MembershipState, Offer } from './membership.js';

interface Acceptance {
  transfer: string;
  accept: string;
}

type TransferPhase = 'idle' | 'proposed' | 'accepted' | 'committed';

interface TransferProgress {
  phase: TransferPhase;
  text?: string;
  eventId?: string;
  transfer?: string;
}

declare function startTransfer(options: {
  store: MembershipStore;
  deviceId: string;
  to: string;
  transfer?: string;
}): Promise<Offer>;
declare function acceptOffer(options: {
  state: MembershipState;
  offer: Offer;
  deviceId: string;
  signPrivate: CryptoKey;
}): Promise<Acceptance>;
declare function recordAcceptance(options: {
  store: MembershipStore;
  acceptance: Acceptance;
}): Promise<void>;
declare function commitTransfer(options: {
  store: MembershipStore;
  deviceId: string;
  signPrivate: CryptoKey;
  time?: number;
}): Promise<{ text: string; eventId: string }>;
declare function resumeTransfer(
  store: MembershipStore,
): Promise<TransferProgress>;
declare function settleTransfer(options: {
  store: MembershipStore;
  eventId: string;
}): Promise<void>;
declare function cancelTransfer(store: MembershipStore): Promise<void>;

export {
  Acceptance,
  TransferPhase,
  TransferProgress,
  startTransfer,
  acceptOffer,
  recordAcceptance,
  commitTransfer,
  resumeTransfer,
  settleTransfer,
  cancelTransfer,
};
