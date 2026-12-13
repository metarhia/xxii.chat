import type { DeviceRecord } from './identity-records.js';
import type { MembershipCache } from './membership-cache.js';
import type { HeadInspection, MembershipStore } from './membership-store.js';
import type { MemberEntry } from './membership.js';

type ChallengeRole = 'server';
type ResponseRole = 'client';
type PrincipalRole = 'client' | 'peer';

type Binding = { conn: string } | { local: string; remote: string };

interface Challenge {
  v: number;
  protocol: number;
  suite: string;
  id: string;
  nonce: string;
  role: ChallengeRole;
  audience: string;
  ttl: number;
  binding: Binding;
}

interface ReadChallenge {
  challenge: Challenge;
  text: string;
  challengeId: string;
}

type Proof =
  | { genesis: string; events: string[] }
  | { genesis: string; anchored: string };

interface ResponseRecord {
  v: number;
  protocol: number;
  challenge: string;
  userId: string;
  deviceId: string;
  head: string;
  gen: number;
  seq: number;
  role: ResponseRole;
  descriptor: DeviceRecord;
  proof?: Proof;
  sig: string;
}

interface Expect {
  role?: ChallengeRole;
  audience?: string;
  binding?: Binding;
}

interface Principal {
  userId: string;
  deviceId: string;
  perms: string[];
  head: string;
  currentHead: string;
  gen: number;
  seq: number;
  stale: boolean;
  conflict: string | null;
  role: PrincipalRole;
  sessionId: string;
  name: string;
  kind: string;
  admin: boolean;
}

interface Issued {
  challenge: Challenge | string;
  issuedAt: number;
}

interface Answer {
  text: string;
  challengeId: string;
}

interface MembershipPosition {
  userId: string;
  deviceId: string;
  head: string;
  gen: number;
  seq: number;
  role: PrincipalRole;
  proof?: Proof;
}

interface Proved {
  userId: string;
  head: string;
  gen: number;
  seq: number;
  proof?: Proof;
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

declare const VERSION: number;
declare const CHALLENGE_MAX_BYTES: number;
declare const RESPONSE_MAX_BYTES: number;
declare const MAX_TTL_MS: number;
declare const MAX_PROOF_EVENTS: number;
declare const ROLES: ChallengeRole[];

declare function originAudience(origin: string): Promise<string>;
declare function createChallenge(options: {
  role: ChallengeRole;
  audience: string;
  binding: Binding;
  ttl?: number;
}): Promise<ReadChallenge>;
declare function serverChallenge(
  audience: string,
  conn: string,
  ttl?: number,
): Promise<ReadChallenge>;
declare function serverExpect(audience: string, conn: string): Expect;
declare function readChallenge(
  input: string | Uint8Array | object,
): Promise<ReadChallenge>;
declare function createResponse(options: {
  challenge: Challenge | string;
  userId: string;
  deviceId: string;
  descriptor: DeviceRecord;
  head: string;
  gen: number;
  seq: number;
  signPrivate: CryptoKey;
  proof?: Proof;
}): Promise<Answer>;
declare function readResponse(
  input: string | Uint8Array | object,
): Promise<{ record: ResponseRecord; body: Omit<ResponseRecord, 'sig'> }>;
declare function answerChallenge(options: {
  challenge: Challenge | string;
  keys: { deviceId: string; signPrivate: CryptoKey };
  descriptor: DeviceRecord;
  genesis: string;
  store: MembershipStore;
  expect?: Expect;
  withProof?: boolean;
  anchored?: boolean;
}): Promise<Answer>;
declare function proveMembership(options: {
  store: MembershipStore;
  deviceId: string;
  genesis: string;
  withProof?: boolean;
  anchored?: boolean;
}): Promise<Proved>;
declare function checkProof(proof: unknown): void;
declare function learnProof(
  cache: MembershipCache,
  record: MembershipPosition,
  anchors?: boolean,
): Promise<{ store: MembershipStore; learned: boolean }>;
declare function checkPosition(
  inspection: HeadInspection,
  record: MembershipPosition,
): void;
declare function checkActive(
  inspection: HeadInspection,
  record: MembershipPosition,
  descriptor: { body: object },
): MemberEntry;
declare function principalOf(
  record: MembershipPosition,
  sessionId: string,
  inspection: HeadInspection,
  entry: MemberEntry,
): Principal;
declare function verifyResponse(options: {
  text: string | Uint8Array;
  issued: Issued;
  cache: MembershipCache;
  now?: number;
  expect?: Expect;
  anchors?: boolean;
}): Promise<{ principal: Principal; learned: boolean }>;
declare function createChallengeTable<Owner extends object>(options?: {
  perOwner?: number | (() => number);
  total?: number | (() => number);
  now?: () => number;
}): ChallengeTable<Owner>;

export {
  ChallengeRole,
  ResponseRole,
  Binding,
  PrincipalRole,
  Challenge,
  ReadChallenge,
  Proof,
  ResponseRecord,
  Expect,
  Principal,
  Issued,
  Answer,
  MembershipPosition,
  Proved,
  ChallengeTable,
  VERSION,
  CHALLENGE_MAX_BYTES,
  RESPONSE_MAX_BYTES,
  MAX_TTL_MS,
  MAX_PROOF_EVENTS,
  ROLES,
  originAudience,
  createChallenge,
  serverChallenge,
  serverExpect,
  readChallenge,
  createResponse,
  readResponse,
  answerChallenge,
  proveMembership,
  checkProof,
  learnProof,
  checkPosition,
  checkActive,
  principalOf,
  verifyResponse,
  createChallengeTable,
};
