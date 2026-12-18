import type { DeviceRecord } from './identity-records.js';
import type { AccountState, DeviceEntry, DeviceKind } from './account-list.js';

type ChallengeRole = 'server';
type ResponseRole = 'client';

interface Challenge {
  v: number;
  protocol: number;
  suite: string;
  id: string;
  nonce: string;
  role: ChallengeRole;
  audience: string;
  ttl: number;
}

interface ReadChallenge {
  challenge: Challenge;
  text: string;
  challengeId: string;
}

interface Guest {
  conversation: string;
  peer: string;
  replica: string;
  seq: number;
  head: string;
}

interface ResponseRecord {
  v: number;
  protocol: number;
  challenge: string;
  userId: string;
  deviceId: string;
  role: ResponseRole;
  descriptor: DeviceRecord;
  channel: string;
  events?: string[];
  guest?: Guest;
  sig: string;
}

interface Expect {
  guest?: boolean;
  role?: ChallengeRole;
  audience?: string;
  channel?: string;
}

interface SignedIn {
  userId: string;
  deviceId: string;
  kind: DeviceKind;
  admin: boolean;
  sessionId: string;
}

type Lookup = (
  userId: string,
  events: string[] | null,
) => Promise<AccountState | null>;

interface Issued {
  challenge: Challenge | string;
  issuedAt: number;
}

interface Answer {
  text: string;
  challengeId: string;
}

interface ChallengeTable<Owner extends object> {
  issue(owner: Owner, read: ReadChallenge): ReadChallenge;
  take(
    owner: Owner,
    challengeId: string,
  ): { challenge: Challenge; issuedAt: number };
  drop(owner: Owner): void;
  count(owner: Owner): number;
  size(): number;
}

declare const AUTH_CHANNEL: string;
declare const CHALLENGE_MAX_BYTES: number;
declare const RESPONSE_MAX_BYTES: number;

declare function originAudience(origin: string): Promise<string>;
declare function channelContext(challengeId: string): Uint8Array;
declare function createChallenge(options: {
  role: ChallengeRole;
  audience: string;
  ttl?: number;
}): Promise<ReadChallenge>;
declare function serverChallenge(
  audience: string,
  ttl?: number,
): Promise<ReadChallenge>;
declare function serverExpect(audience: string, channel: Uint8Array): Expect;
declare function readChallenge(
  input: string | Uint8Array | object,
): Promise<ReadChallenge>;
declare function createResponse(options: {
  challenge: Challenge | string;
  userId: string;
  deviceId: string;
  descriptor: DeviceRecord;
  signPrivate: CryptoKey;
  channel: string;
  events?: string[];
  guest?: Guest;
}): Promise<Answer>;
declare function readResponse(
  input: string | Uint8Array | object,
): Promise<{ record: ResponseRecord; body: Omit<ResponseRecord, 'sig'> }>;
declare function answerChallenge(options: {
  challenge: Challenge | string;
  keys: { deviceId: string; signPrivate: CryptoKey };
  descriptor: DeviceRecord;
  userId: string;
  events?: string[];
  guest?: Guest;
  channel: Uint8Array;
  expect?: Expect;
}): Promise<Answer>;
declare function checkMember(
  state: AccountState,
  record: { deviceId: string },
  descriptor: { body: { sign: string } },
): DeviceEntry;
declare function signedInOf(
  record: { userId: string; deviceId: string },
  sessionId: string,
  state: AccountState,
  device: DeviceEntry,
): SignedIn;
declare function verifyResponse(options: {
  text: string | Uint8Array;
  issued: Issued;
  lookup: Lookup;
  now?: number;
  expect?: Expect;
}): Promise<{ principal: SignedIn }>;
declare function createChallengeTable<Owner extends object>(options?: {
  perOwner?: number | (() => number);
  perGroup?: number | (() => number);
  total?: number | (() => number);
  now?: () => number;
  groupOf?: (owner: Owner) => unknown;
}): ChallengeTable<Owner>;

export {
  ChallengeRole,
  ResponseRole,
  Challenge,
  ReadChallenge,
  Guest,
  ResponseRecord,
  Expect,
  SignedIn,
  Lookup,
  Issued,
  Answer,
  ChallengeTable,
  AUTH_CHANNEL,
  CHALLENGE_MAX_BYTES,
  RESPONSE_MAX_BYTES,
  originAudience,
  channelContext,
  createChallenge,
  serverChallenge,
  serverExpect,
  readChallenge,
  createResponse,
  readResponse,
  answerChallenge,
  checkMember,
  signedInOf,
  verifyResponse,
  createChallengeTable,
};
