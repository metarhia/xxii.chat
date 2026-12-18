import type { KeyPair } from './suite.js';
import type { DeviceRecord } from './identity-records.js';
import type { AccountState, AccountDevice } from './account-list.js';
import type { PairingStatus, PairingMode } from './pairing.js';
import type { Invitation, CodeTarget } from './pairing-invitation.js';
import type { PairingKeys, Terms } from './pairing-keys.js';

/** Where the `add` of the new device stands in the list on the node. */
interface Placed {
  eventId: string;
  head: string;
  seq: number;
}

interface Admitted extends Placed {
  deviceId?: string;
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
  keys: PairingKeys | null;
  rev: number;
  terms: Terms | null;
  admitted: Admitted | null;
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
    state: AccountState;
  },
): Promise<PairingSession>;
declare function createJoinSession(
  options: DeviceOptions & {
    target: Invitation | CodeTarget;
    id?: string;
    policy?: 'merge' | 'replace';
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
  choice: { kind?: 'full' | 'storage' },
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
    /** Appends the `add` event; resolves with its place on the node. */
    add: (args: { device: AccountDevice; pop: string }) => Promise<Placed>;
    now?: number;
  },
): Promise<Step & { admitted?: Admitted & { deviceId: string } }>;
declare function cancel(session: PairingSession, reason?: string): Step;
declare function expire(session: PairingSession, now?: number): PairingSession;
/** A joining device moves to `admitted` when it found itself on the node. */
declare function advance(
  session: PairingSession,
  status: 'admitted' | 'synchronizing' | 'ready',
): PairingSession;
declare function review(session: PairingSession): Review;
/**
 * Checks the list a joining device read from the node: the account,
 * its own descriptor with the agreed kind, the issuer of its `add`
 * and, when known, the place the managing device sent.
 */
declare function checkAdmission(options: {
  texts: string[];
  periods: number[];
  user: string;
  descriptor: DeviceRecord;
  kind: 'full' | 'storage';
  admin: string;
  result?: Partial<Placed>;
}): Promise<{ state: AccountState; eventId: string }>;

export {
  Placed,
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
  checkAdmission,
};
