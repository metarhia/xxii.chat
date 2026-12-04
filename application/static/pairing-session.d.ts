import type { KeyPair } from './suite.js';
import type { DeviceRecord } from './identity-records.js';
import type { MembershipState } from './membership.js';
import type { PairingStatus, PairingMode } from './pairing.js';
import type { Invitation, CodeTarget } from './pairing-invitation.js';
import type { PairingKeys, Terms } from './pairing-keys.js';

interface Completion {
  v: number;
  id: string;
  user: string;
  deviceId: string;
  admission: string;
  head: string;
  gen: number;
  seq: number;
  genesis: Record<string, unknown>;
  events: Record<string, unknown>[];
}

interface Admitted {
  state: MembershipState;
  userId: string;
  eventId: string;
  admission: string;
  genesis: string;
  events: string[];
}

interface PairingSession {
  v: number;
  role: 'admin' | 'join';
  status: PairingStatus;
  error: string;
  method: string;
  mode: PairingMode;
  id: string;
  origin: string;
  exp: number;
  user: string;
  head: string;
  gen: number;
  seq: number;
  keys: PairingKeys | null;
  rev: number;
  terms: Terms | null;
  admitted: Admitted | null;
  completion: Completion | null;
  [name: string]: unknown;
}

interface Step {
  session: PairingSession;
  out: string[];
  error?: string;
}

interface DeviceOptions {
  descriptor: DeviceRecord;
  signPrivate: CryptoKey;
  encKeys?: KeyPair;
  now?: number;
  eph?: KeyPair;
  nonce?: Uint8Array;
}

interface ApproveEntry {
  rev: number;
  sas?: string;
  fingerprint?: string;
}

interface Review {
  role: string;
  status: PairingStatus;
  error: string;
  method: string;
  mode: PairingMode;
  id: string;
  origin: string;
  user: string | null;
  userRows: string[];
  sas: string | null;
  self: { deviceId: string; name: string; kind: string; fingerprint: string[] };
  peer: {
    deviceId: string;
    name: string;
    kind: string;
    fingerprint: string[];
  } | null;
  rev: number;
  terms: Terms | null;
  policy: string;
  approved: boolean;
  peerApproved: boolean;
}

declare function createAdminSession(
  options: DeviceOptions & {
    invite: Invitation;
    state?: MembershipState;
    completion?: Completion | null;
  },
): Promise<PairingSession>;
declare function createJoinSession(
  options: DeviceOptions & {
    target: Invitation | CodeTarget;
    id?: string;
    policy?: 'merge' | 'replace';
    resume?: { user: string } | null;
    ttl?: number;
  },
): Promise<{ session: PairingSession; out: string[] }>;
declare function receive(
  session: PairingSession,
  text: string,
  now?: number,
): Promise<Step>;
declare function setTerms(
  session: PairingSession,
  choice: { perms?: string[]; history?: 'full' | 'none' },
  now?: number,
): Promise<Step>;
declare function approve(
  session: PairingSession,
  entry: ApproveEntry,
  now?: number,
): Promise<Step>;
declare function admit(
  session: PairingSession,
  options: {
    current: () => Promise<{
      state: MembershipState;
      genesis: string | Record<string, unknown>;
      events: Array<string | Record<string, unknown>>;
    }>;
    ask: (text: string) => Promise<string>;
    time?: number;
    now?: number;
  },
): Promise<
  Step & {
    admission?: {
      text: string;
      state: MembershipState;
      eventId: string;
      record: Record<string, unknown>;
    };
    completion?: Completion;
  }
>;
declare function cancel(session: PairingSession, reason?: string): Step;
declare function expire(session: PairingSession, now?: number): PairingSession;
declare function advance(
  session: PairingSession,
  status: 'synchronizing' | 'ready',
): PairingSession;
declare function review(session: PairingSession): Review;

export {
  Completion,
  Admitted,
  PairingSession,
  Step,
  ApproveEntry,
  Review,
  createAdminSession,
  createJoinSession,
  receive,
  setTerms,
  approve,
  admit,
  cancel,
  expire,
  advance,
  review,
};
