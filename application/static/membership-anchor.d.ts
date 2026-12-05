import type { Applied, Created, MembershipState } from './membership.js';
import type { HeadInspection, StoreStatus } from './membership-store.js';

type Source = 'verified' | 'pairing' | 'pinned';

interface Snapshot {
  v: number;
  userId: string;
  gen: number;
  seq: number;
  head: string;
  admin: string;
  epoch: number;
  recoverySerial: number;
  recovery: { sign: string; enc: string | null; serial: number } | null;
  devices: Array<Record<string, unknown> & { deviceId: string }>;
  revoked: string[];
  usedAdmissions: string[];
  usedTransfers: string[];
}

interface AnchoredProof {
  checkpoint: string;
  state: Snapshot;
  events: string[];
}

interface BookItem {
  eventId: string;
  source: Source;
  seq: number;
}

interface AnchorBook {
  add(userId: string, eventId: string, source: Source, seq?: number): void;
  learn(applied: Applied): boolean;
  scan(
    genesis: string | Uint8Array | object,
    events: Array<string | Uint8Array | object>,
  ): Promise<MembershipState>;
  trusts(userId: string, eventId: string): boolean;
  latest(userId: string): BookItem | null;
  forget(userId: string): boolean;
  size(): number;
  export(): Array<{ userId: string; items: BookItem[] }>;
}

interface AnchoredView {
  anchor: { eventId: string; seq: number };
  status(): Promise<StoreStatus>;
  inspect(headId: string): Promise<HeadInspection>;
  historyTo(id: string): Promise<string[]>;
  submitChain(
    events: Array<string | Uint8Array | object>,
  ): Promise<StoreStatus>;
  extend(events: Array<string | Uint8Array | object>): Promise<StoreStatus>;
}

declare const VERSION: number;
declare const SCOPE: string;
declare const MAX_SNAPSHOT_BYTES: number;
declare const MAX_SUFFIX: number;
declare const EVERY: number;
declare const SOURCES: Source[];

declare function snapshotOf(state: MembershipState): Snapshot;
declare function restoreState(snapshot: Snapshot): Promise<MembershipState>;
declare function digestOfSnapshot(snapshot: Snapshot): Promise<string>;
declare function createAnchorEvent(options: {
  state: MembershipState;
  issuer: string;
  signPrivate: CryptoKey;
  time?: number;
}): Promise<Created>;
declare function isAnchorEvent(record: {
  action: string;
  payload: Record<string, unknown>;
}): boolean;
declare function dueAnchor(
  state: MembershipState,
  lastSeq?: number,
  every?: number,
): boolean;
declare function createAnchorBook(options?: {
  maxUsers?: number;
  perUser?: number;
  snapshot?: Array<{ userId: string; items: BookItem[] }>;
}): AnchorBook;
declare function openAnchored(options: {
  book: AnchorBook;
  proof: AnchoredProof;
}): Promise<AnchoredView>;
declare function proveAnchored(options: {
  genesis: string | Uint8Array | object;
  events: string[];
  maxSuffix?: number;
}): Promise<AnchoredProof | null>;

export {
  Source,
  Snapshot,
  AnchoredProof,
  BookItem,
  AnchorBook,
  AnchoredView,
  VERSION,
  SCOPE,
  MAX_SNAPSHOT_BYTES,
  MAX_SUFFIX,
  EVERY,
  SOURCES,
  snapshotOf,
  restoreState,
  digestOfSnapshot,
  createAnchorEvent,
  isAnchorEvent,
  dueAnchor,
  createAnchorBook,
  openAnchored,
  proveAnchored,
};
