import type { Fields } from './authorship-rules.js';
import type { MembershipStore } from './membership-store.js';
import type { MembershipState } from './membership.js';

type Trust = 'verified' | 'unverified';

interface Proof {
  v: number;
  entity: string;
  id: string;
  userId: string;
  deviceId: string;
  membershipHead: string;
  fields: Fields;
  sig: string;
}

type Resolve = (userId: string) => Promise<MembershipStore | null>;

declare const VERSION: number;
declare const PROOF_MAX_BYTES: number;

declare function readProof(text: unknown): Proof;
declare function checkProof(options: {
  text: unknown;
  entity: string;
  id: string;
  record: Record<string, unknown> | undefined;
}): Proof;
declare function sealProof(options: {
  entity: string;
  id: string;
  record: Record<string, unknown>;
  state: Pick<MembershipState, 'userId' | 'head'>;
  deviceId: string;
  signPrivate: CryptoKey;
}): Promise<string>;
declare function verifyProof(options: {
  text: string;
  entity: string;
  id: string;
  record: Record<string, unknown> | undefined;
  resolve: Resolve;
}): Promise<{ userId: string; deviceId: string }>;
declare function trustOf(options: {
  record: Record<string, unknown> | undefined;
  entity: string;
  id: string;
  resolve: Resolve;
}): Promise<Trust>;

export {
  Trust,
  Proof,
  Resolve,
  VERSION,
  PROOF_MAX_BYTES,
  readProof,
  checkProof,
  sealProof,
  verifyProof,
  trustOf,
};
