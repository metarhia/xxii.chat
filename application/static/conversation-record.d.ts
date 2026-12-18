import type { AccountState } from './account-list.js';
import type { Home } from './node-home.js';
export { Home, isHome, sameHome } from './node-home.js';

type Policy = 'block' | 'unblock' | 'remove';
type RecordKind = 'request' | 'accept' | 'policy';

interface Author {
  userId: string;
  deviceId: string;
}

interface Head {
  home: Home;
  seq: number;
  head: string;
}

interface Base extends Author {
  v: 3;
  conversation: string;
}

interface Pair extends Base, Head {
  peer: string;
  nonce: string;
}

interface Records {
  request: Pair & { kind: 'request'; peerHome: Home };
  accept: Pair & { kind: 'accept'; request: string };
  policy: Base & { kind: Policy; request: string; prior: number };
}

type ConversationBody = Records[RecordKind];
interface Signed {
  text: string;
  digest: string;
}
interface SealedRecord<K extends RecordKind = RecordKind> extends Signed {
  body: Records[K];
}
type VerifiedRecord<K extends RecordKind = RecordKind> = Records[K] & Signed;
type Request = VerifiedRecord<'request'> | SealedRecord<'request'>;
type Signer = Author & { signPrivate: CryptoKey };

declare function createRequest(
  options: Signer &
    Head & {
      peer: string;
      peerHome: Home;
      hash?: string;
    },
): Promise<SealedRecord<'request'>>;
declare function createAccept(
  options: Signer &
    Head & {
      request: Request;
      local?: boolean;
    },
): Promise<SealedRecord<'accept'>>;
declare function createPolicy(
  options: Signer & {
    request: Request;
    kind: Policy;
    prior: number;
  },
): Promise<SealedRecord<'policy'>>;
declare function readRecord<K extends RecordKind>(
  text: string,
  kind: K,
): Records[K] & { sig: string };
declare function verifyRecord<K extends RecordKind>(options: {
  text: string;
  kind: K;
  lookup(userId: string, seq?: number): Promise<AccountState | null>;
  request?: Request;
  local?: boolean;
  allowRemoved?: boolean;
}): Promise<VerifiedRecord<K>>;
declare function digestOf(text: string): Promise<string>;
declare function invitationNonce(hash: string): Promise<string>;
declare function peerOfRecord(
  record: { userId: string; peer: string },
  userId: string,
): string;

export {
  RecordKind,
  Policy,
  ConversationBody,
  SealedRecord,
  VerifiedRecord,
  createRequest,
  createAccept,
  createPolicy,
  readRecord,
  verifyRecord,
  peerOfRecord,
  digestOf,
  invitationNonce,
};
