import type { FileManifest } from './file-manifest.js';

interface SealedChunk {
  index: number;
  bytes: Uint8Array;
  id: string;
  plain: string;
  length: number;
}

/**
 * Seals chunk `index` under the key of its file; without a key (`null`)
 * the chunk is its plain bytes. The key and nonce follow from the file
 * key, the index, the length and the plain hash, so the same bytes always
 * give the same chunk and other bytes never reuse a nonce.
 */
declare function sealChunk(options: {
  fileKey?: Uint8Array | null;
  index: number;
  plaintext: Uint8Array;
}): Promise<SealedChunk>;
/** Checks length and digest of a stored chunk; `sealed` adds the tag. */
declare function verifyBlob(
  manifest: FileManifest,
  index: number,
  bytes: Uint8Array,
  sealed: boolean,
): Promise<{ id: string; length: number }>;
declare function openChunk(options: {
  fileKey?: Uint8Array | null;
  manifest: FileManifest;
  index: number;
  bytes: Uint8Array;
}): Promise<Uint8Array>;

export { SealedChunk, sealChunk, verifyBlob, openChunk };
