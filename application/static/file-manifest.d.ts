import type { KeyRef } from './keyring.js';

interface FileKeyRef {
  owner: string;
  epoch: number;
  keyId: string;
}

interface FileMedia {
  name: string;
  mime: string;
  kind?: 'file' | 'image' | 'video' | 'audio' | 'recording';
  width?: number;
  height?: number;
  duration?: number;
}

interface FileManifest {
  v: number;
  scope: string;
  key: FileKeyRef;
  fileId: string;
  rev: number;
  state: 'final' | 'deleted';
  parent: string | null;
  at: number;
  length: number;
  chunkSize: number;
  salt: string;
  root: string;
  media: FileMedia | null;
  chunks: string[];
}

interface ChunkEntry {
  id: string;
  plain: string;
}

interface KeyLookup {
  find(scope: string, keyId: string): KeyRef | null;
  latest(scope: string, owner: string): KeyRef | null;
  material(ref: KeyRef): Uint8Array;
}

interface ManifestHeader {
  v: number;
  scope: string;
  owner: string;
  fileId: string;
  rev: number;
  keyEpoch: number;
  keyId: string;
  salt: string;
}

interface RangePart {
  index: number;
  from: number;
  to: number;
}

declare const VERSION: number;
declare const MIN_CHUNK: number;
declare const DEFAULT_CHUNK: number;
declare const MAX_CHUNK: number;
declare const MAX_CHUNKS: number;
declare const MAX_LENGTH: number;
declare const TAG_BYTES: number;

declare function blobIdOf(bytes: Uint8Array): Promise<string>;
declare function plainHashOf(bytes: Uint8Array): Promise<string>;
declare function chunkCount(length: number, chunkSize: number): number;
declare function chunkLength(manifest: FileManifest, index: number): number;
declare function rootOf(
  length: number,
  chunkSize: number,
  plains: string[],
): Promise<string>;
declare function validateManifest(manifest: unknown): Promise<FileManifest>;
declare function entryOf(manifest: FileManifest, index: number): ChunkEntry;
declare function createManifest(options: {
  scope: string;
  key: FileKeyRef;
  chunks: ChunkEntry[];
  length: number;
  chunkSize: number;
  media: FileMedia | null;
  fileId?: string;
  rev?: number;
  parent?: string | null;
  state?: 'final' | 'deleted';
  at?: number;
  salt?: Uint8Array | string;
}): Promise<FileManifest>;
declare function createTombstone(
  previous: FileManifest,
  options?: { parent?: string | null; at?: number; rev?: number },
): Promise<FileManifest>;
declare function contentKeyOf(
  keyring: KeyLookup,
  scope: string,
  key: FileKeyRef,
): Uint8Array;
declare function deriveKey(
  contentKey: Uint8Array,
  salt: Uint8Array,
  purpose: string,
  header: object,
): Promise<{ key: Uint8Array; nonce: Uint8Array; aad: Uint8Array }>;
declare function sealManifest(options: {
  keyring: KeyLookup;
  manifest: FileManifest;
  ref?: KeyRef;
  salt?: Uint8Array;
}): Promise<{ text: string; id: string; header: ManifestHeader }>;
declare function openManifest(options: {
  keyring: KeyLookup;
  text: string;
  id?: string;
}): Promise<{ manifest: FileManifest; id: string; header: ManifestHeader }>;
declare function rangeOf(
  manifest: FileManifest,
  start: number,
  end: number,
): RangePart[];

export {
  FileKeyRef,
  FileMedia,
  FileManifest,
  ChunkEntry,
  KeyLookup,
  ManifestHeader,
  RangePart,
  VERSION,
  MIN_CHUNK,
  DEFAULT_CHUNK,
  MAX_CHUNK,
  MAX_CHUNKS,
  MAX_LENGTH,
  TAG_BYTES,
  blobIdOf,
  plainHashOf,
  chunkCount,
  chunkLength,
  rootOf,
  validateManifest,
  entryOf,
  createManifest,
  createTombstone,
  contentKeyOf,
  deriveKey,
  sealManifest,
  openManifest,
  rangeOf,
};
