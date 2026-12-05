import type { BlobRemote } from './file-sources.js';

interface BlobConnection {
  active: boolean;
  load(unit: string): Promise<unknown>;
  api: Record<string, any>;
}

interface BlobRelay extends BlobRemote {
  available(): boolean;
}

declare function codeOf(error: unknown): string;
declare function createBlobRelay(options: {
  connection(): BlobConnection | null;
  storage: import('globalstorage').Storage;
  storageEnabled?(): Promise<boolean>;
}): BlobRelay;

export { BlobConnection, BlobRelay, codeOf, createBlobRelay };
