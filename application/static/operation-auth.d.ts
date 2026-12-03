import type { MembershipStore } from './membership-store.js';
import type { MembershipState } from './membership.js';

interface VerifiedOperation {
  userId: string;
  deviceId: string;
  perms: string[];
  state: MembershipState;
  head: string;
  currentHead: string;
  stale: boolean;
  revokedAfter: boolean;
  conflict: string | null;
}

interface OperationScope {
  class: 'personal' | 'direct';
  userId?: string;
  conversation?: string;
}

declare const OPERATION_MAX_BYTES: number;

declare function signOperation(
  signPrivate: CryptoKey,
  body: object,
  purpose?:
    | 'operation'
    | 'envelope'
    | 'archive'
    | 'conversation'
    | 'authorship',
): Promise<string>;
declare function verifyOperation(options: {
  store: MembershipStore;
  body: object;
  signature: string;
  deviceId: string;
  head: string;
  purpose?:
    | 'operation'
    | 'envelope'
    | 'archive'
    | 'conversation'
    | 'authorship';
  capability?: string | string[];
  scope?: OperationScope;
  allowRevoked?: boolean;
}): Promise<VerifiedOperation>;

export {
  VerifiedOperation,
  OperationScope,
  OPERATION_MAX_BYTES,
  signOperation,
  verifyOperation,
};
