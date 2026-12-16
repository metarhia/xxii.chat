import type { DeviceBody, DeviceRecord } from './identity-records.js';
import type { MembershipState as BaseState } from './identity-records.js';
import type { RecoveryPayload } from './recovery-keys.js';

type Action =
  | 'admit'
  | 'revoke'
  | 'permissions'
  | 'transfer-admin'
  | 'rotate-recovery'
  | 'checkpoint'
  | 'recover';

interface MemberEntry {
  deviceId: string;
  descriptor: DeviceBody;
  perms: string[];
  since: number;
  admission?: string;
  history?: 'full' | 'none';
}

interface MembershipState extends BaseState {
  devices: Map<string, MemberEntry>;
  recoverySerial: number;
}

interface EventRecord {
  v: number;
  userId: string;
  gen: number;
  seq: number;
  prev: string;
  issuer: string;
  action: Action;
  time: number;
  payload: Record<string, unknown>;
  sig: string;
}

interface Position {
  userId: string;
  gen: number;
  seq: number;
  prev: string;
}

interface Offer extends Position {
  transfer: string;
  from: string;
  to: string;
}

interface Applied {
  state: MembershipState;
  record: EventRecord;
  eventId: string;
}

interface Created extends Applied {
  text: string;
}

interface Issuer {
  state: MembershipState;
  issuer: string;
  signPrivate: CryptoKey;
  time?: number;
}

type EncAnswer = (
  challenge: { enc: Uint8Array; ct: Uint8Array },
  binding: Uint8Array,
) => Promise<Uint8Array>;

declare const VERSION: number;
declare const EVENT_MAX_BYTES: number;
declare const MAX_DEVICES: number;
declare const MAX_EVENTS: number;
declare const RECOVERY_ISSUER: string;

declare function readEvent(input: string | Uint8Array | object): Promise<{
  record: EventRecord;
  body: Omit<EventRecord, 'sig'>;
  eventId: string;
}>;
declare function applyEvent(
  state: MembershipState,
  input: string | Uint8Array | object,
): Promise<Applied>;
declare function readStart(input: string | Uint8Array | object): Promise<{
  userId: string;
  state: MembershipState;
}>;
declare function replay(
  genesis: string | Uint8Array | object,
  events: Array<string | Uint8Array | object>,
): Promise<{ state: MembershipState; ids: string[]; userId: string }>;
declare function createEvent(
  options: Issuer & {
    action: Action;
    payload: Record<string, unknown>;
    gen?: number;
  },
): Promise<Created>;
declare function createAdmit(
  options: Issuer & {
    device: DeviceRecord;
    perms: string[];
    history: 'full' | 'none';
    pop: string;
    answerEnc: EncAnswer;
    admission?: string;
  },
): Promise<Created>;
declare function createRevoke(
  options: Issuer & { device: string; reason: string },
): Promise<Created>;
declare function createPermissions(
  options: Issuer & { device: string; perms: string[] },
): Promise<Created>;
declare function createTransfer(
  options: Issuer & { transfer: string; to: string; accept: string },
): Promise<Created>;
declare function createRotateRecovery(
  options: Issuer & { recovery: RecoveryPayload | null },
): Promise<Created>;
declare function createCheckpoint(
  options: Issuer & {
    scope: string;
    epoch: number;
    count: number;
    root: string;
  },
): Promise<Created>;
declare function positionOf(state: MembershipState, gen?: number): Position;
declare function admitPopBody(
  position: Position,
  admission: string,
  deviceId: string,
): object;
declare function recoverPopBody(
  position: Position,
  deviceId: string,
  serial: number,
  epoch: number,
): object;
declare function acceptBody(
  position: Position,
  transfer: string,
  from: string,
  to: string,
): object;
declare function signAdmitPop(
  signPrivate: CryptoKey,
  state: MembershipState,
  admission: string,
  deviceId: string,
): Promise<string>;
declare function signAccept(
  signPrivate: CryptoKey,
  offer: Offer,
): Promise<string>;
declare function offerTransfer(
  state: MembershipState,
  to: string,
  transfer?: string,
): Offer;
declare function checkOffer(
  state: MembershipState,
  offer: Offer,
  deviceId: string,
): void;
declare function verifyEnc(
  device: DeviceBody,
  binding: Uint8Array,
  answer: EncAnswer,
): Promise<void>;
declare function walk(
  genesis: string | Uint8Array | object,
  events: Array<string | Uint8Array | object>,
  visit: (applied: Applied) => void,
): Promise<MembershipState>;
declare function admitBinding(
  position: Position,
  admission: string,
  deviceId: string,
): Uint8Array;
declare function stateSummary(state: MembershipState): {
  userId: string;
  gen: number;
  seq: number;
  head: string;
  admin: string;
  epoch: number;
  recoverySerial: number;
  devices: string[];
  revoked: string[];
};

export {
  Action,
  MemberEntry,
  MembershipState,
  EventRecord,
  Position,
  Offer,
  Applied,
  Created,
  Issuer,
  EncAnswer,
  VERSION,
  EVENT_MAX_BYTES,
  MAX_DEVICES,
  MAX_EVENTS,
  RECOVERY_ISSUER,
  readEvent,
  applyEvent,
  readStart,
  walk,
  replay,
  createEvent,
  createAdmit,
  createRevoke,
  createPermissions,
  createTransfer,
  createRotateRecovery,
  createCheckpoint,
  positionOf,
  admitPopBody,
  recoverPopBody,
  acceptBody,
  signAdmitPop,
  signAccept,
  offerTransfer,
  checkOffer,
  verifyEnc,
  admitBinding,
  stateSummary,
};
