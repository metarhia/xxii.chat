import type { AnchorBook } from './membership-anchor.js';
import type { MembershipStore } from './membership-store.js';

interface LearnInput {
  genesis: string;
  events?: string[];
}

interface Learned {
  userId: string;
  store: MembershipStore;
  isNew: boolean;
  learned: boolean;
}

interface MembershipCache {
  book: AnchorBook;
  observe(store: MembershipStore): Promise<void>;
  learn(input: LearnInput): Promise<Learned>;
  get(userId: string): Promise<MembershipStore | null>;
  has(userId: string): boolean;
  forget(userId: string): boolean;
  size(): number;
}

declare const DEFAULT_MAX_USERS: number;
declare const MAX_PROOF_EVENTS: number;

declare function createMembershipCache(options?: {
  max?: number;
  isPinned?: (userId: string) => boolean;
  book?: AnchorBook;
}): MembershipCache;

export {
  LearnInput,
  Learned,
  MembershipCache,
  DEFAULT_MAX_USERS,
  MAX_PROOF_EVENTS,
  createMembershipCache,
};
