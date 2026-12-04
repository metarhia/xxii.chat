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
  storageEnabled?(): Promise<boolean>;
  send(
    server: BlobConnection,
    blob: Blob,
    call: (stream: string) => Promise<unknown>,
  ): Promise<unknown>;
  read(
    server: BlobConnection,
    call: (stream: string) => Promise<unknown>,
    signal?: AbortSignal,
  ): Promise<Blob>;
}): BlobRelay;

export { BlobConnection, BlobRelay, codeOf, createBlobRelay };
