/**
 * Version 3: the content only. `chunks` holds `id + plain` (128 hex) per
 * chunk, `id` the SHA-256 of the stored chunk and `plain` its plain hash.
 */
interface FileManifest {
  v: number;
  length: number;
  chunkSize: number;
  chunks: string[];
}

interface ChunkEntry {
  id: string;
  plain: string;
}

interface RangePart {
  index: number;
  from: number;
  to: number;
}

declare const VERSION: number;
declare const DEFAULT_CHUNK: number;
declare const MAX_CHUNK: number;
declare const MAX_CHUNKS: number;
declare const MAX_LENGTH: number;
declare const TAG_BYTES: number;
declare const KEY_BYTES: number;
declare const EMPTY: Uint8Array;

/** Personal scopes, direct chats and closed groups seal their files. */
declare function isSealedScope(scope: string): boolean;
declare function blobIdOf(bytes: Uint8Array): Promise<string>;
declare function plainHashOf(bytes: Uint8Array): Promise<string>;
/** 1 MiB, larger in whole MiB past 16,384 chunks. */
declare function chunkSizeOf(length: number): number;
declare function chunkLength(manifest: FileManifest, index: number): number;
declare function validateManifest(manifest: unknown): FileManifest;
declare function entryOf(manifest: FileManifest, index: number): ChunkEntry;
declare function chunkIdsOf(manifest: FileManifest): string[];
declare function createManifest(options: {
  length: number;
  chunks: ChunkEntry[];
}): FileManifest;
declare function deriveKey(
  contentKey: Uint8Array,
  salt: Uint8Array,
  purpose: string,
  header: object,
): Promise<{ key: Uint8Array; nonce: Uint8Array; aad: Uint8Array }>;
/** 32 random bytes, the key of one sealed file. */
declare function newFileKey(): Uint8Array;
/** `file/no-key` unless it is a file key. */
declare function checkFileKey(fileKey: unknown): Uint8Array;
/** The `key` of a file item: `''` gives `null`, otherwise `file/key`. */
declare function readFileKey(text: string): Uint8Array | null;
declare function fileKeyText(fileKey: Uint8Array | null): string;
/**
 * Deterministic sealing of a manifest or details: the key and a MAC key
 * come from the file key in the domain of `purpose`, the IV is the MAC of
 * the plaintext. Gives the canonical `{ v, iv, ct }`.
 */
declare function sealBlob(
  fileKey: Uint8Array,
  purpose: string,
  plaintext: Uint8Array,
): Promise<string>;
declare function openBlob(
  fileKey: Uint8Array,
  purpose: string,
  record: unknown,
  code: string,
): Promise<Uint8Array>;
/** Parses stored text and checks its digest against `id` if given. */
declare function readBlob(
  text: string,
  id?: string,
): Promise<{ record: unknown; id: string }>;
/** Without a key the manifest is its canonical text. */
declare function sealManifest(options: {
  fileKey?: Uint8Array | null;
  manifest: FileManifest;
}): Promise<{ text: string; id: string }>;
/** `file/no-key` for a sealed manifest without a key. */
declare function openManifest(options: {
  fileKey?: Uint8Array | null;
  text: string;
  id?: string;
}): Promise<{ manifest: FileManifest; id: string }>;
interface ManifestProof {
  seal: CryptoKey;
  iv: string;
}
declare function manifestProof(
  fileKey: Uint8Array | null,
  text: string,
): Promise<ManifestProof | null>;
declare function storedManifest(
  manifest: FileManifest,
  proof: ManifestProof | null,
): Promise<Uint8Array>;
declare function rangeOf(
  manifest: FileManifest,
  start: number,
  end: number,
): RangePart[];

export {
  FileManifest,
  ManifestProof,
  manifestProof,
  storedManifest,
  ChunkEntry,
  RangePart,
  VERSION,
  DEFAULT_CHUNK,
  MAX_CHUNK,
  MAX_CHUNKS,
  MAX_LENGTH,
  TAG_BYTES,
  KEY_BYTES,
  EMPTY,
  isSealedScope,
  blobIdOf,
  plainHashOf,
  chunkSizeOf,
  chunkLength,
  validateManifest,
  entryOf,
  chunkIdsOf,
  createManifest,
  deriveKey,
  newFileKey,
  checkFileKey,
  readFileKey,
  fileKeyText,
  sealBlob,
  openBlob,
  readBlob,
  sealManifest,
  openManifest,
  rangeOf,
};
