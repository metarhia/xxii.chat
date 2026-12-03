import type { MembershipStore } from './membership-store.js';
import type { MembershipState } from './membership.js';

type RecordKind = 'request' | 'accept';

interface ConversationBody {
  v: number;
  kind: RecordKind;
  conversation: string;
  userId: string;
  deviceId: string;
  membershipHead: string;
  peer: string;
  nonce: string;
  request?: string;
}

interface SealedRecord {
  text: string;
  body: ConversationBody;
  digest: string;
}

interface VerifiedRecord {
  kind: RecordKind;
  conversation: string;
  userId: string;
  deviceId: string;
  peer: string;
  digest: string;
  text: string;
}

declare const VERSION: number;
declare const RECORD_MAX_BYTES: number;

declare function createRequest(options: {
  state: MembershipState;
  deviceId: string;
  signPrivate: CryptoKey;
  peer: string;
}): Promise<SealedRecord>;
declare function createAccept(options: {
  state: MembershipState;
  deviceId: string;
  signPrivate: CryptoKey;
  request: SealedRecord;
}): Promise<SealedRecord>;
declare function readRecord(
  text: string,
  kind: RecordKind,
): ConversationBody & { sig: string };
declare function verifyRecord(options: {
  text: string;
  kind: RecordKind;
  resolve: (userId: string) => Promise<MembershipStore | null>;
  request?: { digest: string; userId: string; peer: string };
  allowRevoked?: boolean;
}): Promise<VerifiedRecord>;
declare function peerOfRecord(
  record: { userId: string; peer: string },
  userId: string,
): string;

export {
  RecordKind,
  ConversationBody,
  SealedRecord,
  VerifiedRecord,
  VERSION,
  RECORD_MAX_BYTES,
  createRequest,
  createAccept,
  readRecord,
  verifyRecord,
  peerOfRecord,
};
