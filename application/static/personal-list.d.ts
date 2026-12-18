import type { CrdtStamp, CrdtState } from 'globalstorage';
import type { AccountState, DeviceEntry } from './account-list.js';
import type { RecordRef } from './chat-entry.js';

declare const HOUR_MS: number;

type PersonalType = 'set' | 'remove' | 'checkpoint';

/**
 * Signed as the header with `content`, the hex SHA-256 of the `ct` bytes
 * or of the 32 bytes of `live`.
 */
interface PersonalHeader {
  v: 1;
  /** `personal:<userId>`. */
  scope: string;
  userId: string;
  deviceId: string;
  opId: string;
  type: PersonalType;
  /** b64u HMAC of the clear name with `nameKey`; `''` in a checkpoint. */
  name: string;
  /**
   * `set`, `remove`: the seq of the living `set` of the name, or 0. A
   * checkpoint: the head seq its `live` was taken at.
   */
  prev: number;
  /** The key number of the account, `personalKey(number)`. */
  number: number;
  /** Digests the entry keeps alive, sorted; none in `remove`. */
  blobs: string[];
  /**
   * Distinct digests stored under the operation: blobs, details and
   * chunks; 0 exactly when `blobs` is empty, at most 65536.
   */
  parts: number;
  /** 16 bytes b64u of the `op-key` derivation; `''` in a checkpoint. */
  salt: string;
  /** H1: the newest node record the device checked. */
  record: RecordRef | null;
}

interface PersonalEntry {
  text: string;
  header: PersonalHeader;
  /** `null` for a checkpoint. */
  ct: Uint8Array | null;
  /** b64u hash of the living names; only a checkpoint. */
  live: string | null;
  /** The bytes the signature covers by their hash. */
  bytes: Uint8Array;
  sig: string;
}

/** `set` holds the whole CRDT state of the record; `remove` only its name. */
interface PersonalContent {
  /** `<collection>:<target>`. */
  name: string;
  state?: CrdtState;
}

interface Created {
  text: string;
  header: PersonalHeader;
  opId: string;
}

interface Author {
  userId: string;
  deviceId: string;
  signPrivate: CryptoKey;
  number: number;
  opId?: string;
  record?: RecordRef | null;
}

/** As the newest checkpoint stands: its seq, period, `prev` and `live`. */
interface Checkpoint {
  seq: number;
  period: number;
  prev: number;
  live: string;
}

/** One entry after the checkpoint, as PD3 replays it. */
interface Brief {
  seq: number;
  type: PersonalType;
  name: string;
  prev: number;
}

/** `<collection>:<target>`, at most 128 characters. */
declare function isRecordId(id: unknown): id is string;
declare function createPersonalEntry(
  options: Author & {
    type: 'set' | 'remove';
    /** The clear name. */
    clear: string;
    state?: CrdtState;
    prev: number;
    blobs?: string[];
    /** From `files.seal` or `files.stage`; `blobs.length` by default. */
    parts?: number;
    material: Uint8Array;
    nameKey: Uint8Array;
  },
): Promise<Created>;
declare function createCheckpoint(
  options: Author & { live: string; prev: number },
): Promise<Created>;
/**
 * Shape only: `entry/parse`, `entry/size`, `entry/fields`,
 * `entry/version`, `entry/header`, `entry/type`. Runs on the server.
 */
declare function readPersonalEntry(text: string): PersonalEntry;
/**
 * A full device of the account at `period` (`entry/denied`), a known
 * number (`entry/key`) and the signature (`entry/signature`).
 */
declare function verifyPersonalEntry(
  parsed: PersonalEntry,
  account: AccountState | null,
  period?: number,
): Promise<DeviceEntry>;
/** `entry/decrypt`, `entry/body`, `entry/name` for a MAC of another name. */
declare function openPersonalEntry(
  parsed: PersonalEntry,
  material: Uint8Array,
  nameKey: Uint8Array,
): Promise<PersonalContent>;
/** Over the living names and seqs; at most 4 MiB. */
declare function liveOf(index: Map<string, number>): Promise<string>;
/** The checkpoint stands right after the head it was taken at. */
declare function isPlaced(checkpoint: Checkpoint): boolean;
/** PD3; `personal/index` when the node's index does not hold. */
declare function checkIndex(input: {
  index: Map<string, number>;
  checkpoint: Checkpoint | null;
  later: Brief[];
}): Promise<void>;
/** PD2: none yet, an hour past, or a full device added since. */
declare function isCheckpointDue(
  last: Checkpoint | null,
  account: AccountState,
  period: number,
): boolean;
declare function stampOf(time: number, replica: string): CrdtStamp;
/** A change of fields as a delta; `null` clears a field. */
declare function changeOf(
  fields: Record<string, unknown>,
  stamp: CrdtStamp,
): CrdtState;
/** The living state joined with the own pending change. */
declare function writtenOf(
  living: CrdtState | null,
  pending: CrdtState,
): CrdtState;
/** What of `pending` the written state does not hold. */
declare function restOf(written: CrdtState, pending: CrdtState): CrdtState;
declare function isEmpty(delta: CrdtState): boolean;
/** Plain values without cleared fields; `null` when none is left. */
declare function valueOf(
  state: CrdtState | null,
): Record<string, unknown> | null;

export {
  HOUR_MS,
  PersonalType,
  PersonalHeader,
  PersonalEntry,
  PersonalContent,
  Checkpoint,
  Brief,
  isRecordId,
  createPersonalEntry,
  createCheckpoint,
  readPersonalEntry,
  verifyPersonalEntry,
  openPersonalEntry,
  liveOf,
  isPlaced,
  checkIndex,
  isCheckpointDue,
  stampOf,
  changeOf,
  writtenOf,
  restOf,
  isEmpty,
  valueOf,
};
