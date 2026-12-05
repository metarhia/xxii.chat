import type { MembershipCache } from './membership-cache.js';
import type { MembershipStore } from './membership-store.js';

interface MembershipChain {
  genesis: string;
  events: string[];
}

declare const PAGE: number;

declare function checkChain(chain: MembershipChain): void;
declare function proofOf(
  genesis: string,
  store: MembershipStore,
): Promise<MembershipChain>;
declare function chainOf(
  genesis: string,
  store: MembershipStore,
): Promise<MembershipChain>;
declare function learnChain(
  cache: MembershipCache,
  chain: MembershipChain,
): Promise<{
  userId: string;
  store: MembershipStore;
  isNew: boolean;
  learned: boolean;
}>;

export { MembershipChain, PAGE, checkChain, proofOf, chainOf, learnChain };
