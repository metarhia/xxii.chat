import type { OpenOptions, OperationHeader } from './protected-operation.js';

interface SnapshotManifest {
  v: number;
  count: number;
  covered: number;
  opsRoot: string;
  docHash: string;
  size: number;
  parts: Array<{ opId: string; digest: string }>;
}

interface SnapshotDelta {
  id: string;
  entity: string;
  target: string;
  data: Record<string, unknown>;
}

interface VerifiedSnapshot {
  header: OperationHeader;
  manifest: SnapshotManifest;
  ops: Array<[string, string, string]>;
  deltas: SnapshotDelta[];
  texts: string[];
  sender: unknown;
}

declare const VERSION: number;
declare const MANIFEST: string;
declare const PART: string;
declare const PART_BYTES: number;
declare const MAX_PARTS: number;

declare function rootOf(
  entries: Array<[string, string, string]>,
): Promise<string>;
declare function createSnapshot(options: {
  scope: string;
  state: unknown;
  deviceId: string;
  signPrivate: CryptoKey;
  keyring: unknown;
  ref: unknown;
  ctr: () => Promise<number>;
  ops: Array<{ deviceId: string; opId: string; digest: string }>;
  deltas: SnapshotDelta[];
  covered: number;
}): Promise<{
  texts: string[];
  manifest: SnapshotManifest;
  opId: string;
  header: OperationHeader;
  entries: Array<[string, string, string]>;
}>;
declare function verifySnapshot(options: {
  texts: string[];
  context: Omit<OpenOptions, 'text'>;
  scope: string;
  userId: string;
}): Promise<VerifiedSnapshot>;
declare function coverageOf(
  snapshot: VerifiedSnapshot,
  fetched: string[],
): Promise<string[]>;

export {
  SnapshotManifest,
  SnapshotDelta,
  VerifiedSnapshot,
  VERSION,
  MANIFEST,
  PART,
  PART_BYTES,
  MAX_PARTS,
  rootOf,
  createSnapshot,
  verifySnapshot,
  coverageOf,
};
