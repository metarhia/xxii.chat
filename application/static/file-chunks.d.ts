import type { FileKeyRef, FileManifest, KeyLookup } from './file-manifest.js';

interface FileIdentity {
  scope: string;
  key: FileKeyRef;
  fileId: string;
  salt: string;
}

interface SealedChunk {
  index: number;
  bytes: Uint8Array;
  id: string;
  plain: string;
  length: number;
}

declare function sealChunk(options: {
  keyring: KeyLookup;
  file: FileIdentity;
  index: number;
  plaintext: Uint8Array;
}): Promise<SealedChunk>;
declare function verifyBlob(
  manifest: FileManifest,
  index: number,
  bytes: Uint8Array,
): Promise<{ id: string; length: number }>;
declare function openChunk(options: {
  keyring: KeyLookup;
  manifest: FileManifest;
  index: number;
  bytes: Uint8Array;
}): Promise<Uint8Array>;

export { FileIdentity, SealedChunk, sealChunk, verifyBlob, openChunk };
