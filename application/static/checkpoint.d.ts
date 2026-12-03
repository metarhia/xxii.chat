import type { Created, MembershipState } from './membership.js';
import type { Applied } from './membership.js';
import type { OperationHeader } from './protected-operation.js';

interface Entry {
  deviceId: string;
  opId: string;
  digest: string;
}

interface Proof {
  index: number;
  path: string[];
}

interface Commitment {
  scope: string;
  epoch: number;
  count: number;
  root: string;
}

interface CheckpointSet extends Commitment {
  entries: Entry[];
  find(deviceId: string, opId: string, digest: string): number;
  prove(deviceId: string, opId: string, digest: string): Proof | null;
}

interface CheckpointItem extends Commitment {
  eventId: string;
  userId: string;
  seq: number;
  gen: number;
  issuer: string;
}

interface CheckpointIndex {
  add(applied: Applied): CheckpointItem | null;
  scan(
    genesis: string | Uint8Array | object,
    events: Array<string | Uint8Array | object>,
  ): Promise<MembershipState>;
  retain(isKept: (eventId: string) => boolean): void;
  get(eventId: string): CheckpointItem | null;
  list(scope: string): CheckpointItem[];
  size(): number;
}

interface ProofEntry extends Proof {
  deviceId: string;
  opId: string;
  checkpoint: string;
}

interface Certifier {
  addProof(entry: ProofEntry): boolean;
  addSet(eventId: string, entries: Entry[]): Promise<boolean>;
  certified(header: OperationHeader, digest: string): Promise<boolean>;
  forget(key: string): boolean;
  size(): number;
}

declare const MAX_LEAVES: number;
declare const MAX_PATH: number;
declare const RECOVERY_ID: number;
declare const RECOVERY_SALT: number;

declare function anchorHash(bytes: Uint8Array): Promise<Uint8Array>;
declare function recoveryHash(tag: number, text: string): Promise<Uint8Array>;
declare function keyOf(entry: { deviceId: string; opId: string }): string;
declare function isEntry(entry: unknown): entry is Entry;
declare function createSet(options: {
  scope: string;
  epoch: number;
  entries: Entry[];
}): Promise<CheckpointSet>;
declare function issueCheckpoint(options: {
  state: MembershipState;
  issuer: string;
  signPrivate: CryptoKey;
  scope: string;
  entries: Entry[];
  time?: number;
}): Promise<{ set: CheckpointSet; event: Created }>;
declare function splitEntries(entries: Entry[], size?: number): Entry[][];
declare function verifyInclusion(options: {
  checkpoint: Commitment;
  entry: Entry;
  proof: Proof;
}): Promise<boolean>;
declare function readCheckpoint(applied: Applied): CheckpointItem | null;
declare function createIndex(): CheckpointIndex;
declare function createCertifier(options: {
  index: CheckpointIndex;
}): Certifier;

export {
  Entry,
  Proof,
  Commitment,
  CheckpointSet,
  CheckpointItem,
  CheckpointIndex,
  ProofEntry,
  Certifier,
  MAX_LEAVES,
  MAX_PATH,
  RECOVERY_ID,
  RECOVERY_SALT,
  recoveryHash,
  anchorHash,
  keyOf,
  isEntry,
  createSet,
  issueCheckpoint,
  splitEntries,
  verifyInclusion,
  readCheckpoint,
  createIndex,
  createCertifier,
};
