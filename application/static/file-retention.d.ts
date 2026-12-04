import type { FileManifest } from './file-manifest.js';

interface FileEntry {
  manifestId: string;
  fileId: string;
  rev: number;
  state: 'final' | 'deleted';
  parent: string | null;
  at: number;
  chunks: string[];
}

interface Hold {
  id: string;
  kind?: string;
  until?: number | null;
  manifests?: string[];
  blobs?: string[];
}

interface Holder {
  id: string;
  persistent: boolean;
  authorized: boolean;
  blobs?: Set<string>;
  has?(id: string): boolean;
}

interface LocalBlob {
  size: number;
  used?: number;
  pinned?: boolean;
}

interface StoredBlob {
  at: number;
  staged?: boolean;
  pinned?: boolean;
}

interface Device {
  id: string;
  lastSeen: number;
  acked: Set<string> | ((manifestId: string) => boolean);
}

declare const MIN_RETENTION: number;
declare const MAX_OFFLINE: number;
declare const GRACE: number;
declare const STAGED_GRACE: number;

declare function describe(
  manifest: FileManifest,
  manifestId: string,
): FileEntry;
declare function activeOf(
  entries: FileEntry[],
  expired?: Set<string>,
): Map<string, FileEntry>;
declare function liveOf(options: {
  entries: FileEntry[];
  holds?: Hold[];
  expired?: Set<string>;
  now: number;
}): Set<string>;
declare function copiesOf(
  id: string,
  holders: Holder[],
  self: string,
): Holder[];
declare function planEviction(options: {
  local: Map<string, LocalBlob>;
  entries: FileEntry[];
  holds?: Hold[];
  holders?: Holder[];
  self: string;
  need: number;
  now: number;
  expired?: Set<string>;
  explicit?: boolean;
}): {
  evict: string[];
  freed: number;
  refused: Array<{ id: string; reason: 'pinned' | 'only-copy' }>;
  warnings: string[];
  enough: boolean;
};
declare function planDelete(
  entries: FileEntry[],
  fileId: string,
  options?: { expired?: Set<string> },
): { fileId: string; rev: number; parent: string; state: 'deleted' };
declare function tombstoneStatus(options: {
  entry: FileEntry;
  devices: Device[];
  now: number;
  since?: number;
  minRetention?: number;
  maxOffline?: number;
}): { ready: boolean; waiting: string[]; stale: string[]; isOld: boolean };
declare function planCollect(options: {
  stored: Map<string, StoredBlob>;
  entries: FileEntry[];
  holds?: Hold[];
  expired?: Set<string>;
  now: number;
  grace?: number;
  stagedGrace?: number;
}): { remove: string[]; kept: { live: number; young: number } };
declare function completeness(
  entries: FileEntry[],
  has: (id: string) => boolean,
  expired?: Set<string>,
): {
  files: number;
  complete: number;
  chunks: number;
  present: number;
  incomplete: string[];
};

export {
  FileEntry,
  Hold,
  Holder,
  LocalBlob,
  StoredBlob,
  Device,
  MIN_RETENTION,
  MAX_OFFLINE,
  GRACE,
  STAGED_GRACE,
  describe,
  activeOf,
  liveOf,
  copiesOf,
  planEviction,
  planDelete,
  tombstoneStatus,
  planCollect,
  completeness,
};
