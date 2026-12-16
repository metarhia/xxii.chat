import type { MembershipStore, SubmitResult } from './membership-store.js';

declare function lastAnchor(store: MembershipStore): Promise<number>;
declare function anchorIfDue(options: {
  store: MembershipStore;
  deviceId: string;
  signPrivate: CryptoKey;
  now?: () => number;
}): Promise<SubmitResult | null>;

export { lastAnchor, anchorIfDue };
