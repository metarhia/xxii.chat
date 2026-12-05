import type { BlobStore } from './protected-file-manifests.js';
import type { FileManifest } from './file-manifest.js';
import type { FileSource } from './file-sources.js';
interface DownloadResult {
  state: 'complete' | 'cancelled' | 'failed' | 'unavailable' | 'quota';
  code?: string;
}

interface FileFetcher {
  chunk(
    manifest: FileManifest,
    index: number,
    signal?: AbortSignal,
  ): Promise<Uint8Array>;
  manifestBytes(id: string, signal?: AbortSignal): Promise<Uint8Array | null>;
  unban(): void;
}

declare function createFetcher(options: {
  blobs: BlobStore;
  sources: () => FileSource[];
  limits: () => { perSource: number };
  report?: (error: Error) => void;
}): FileFetcher;

export { DownloadResult, FileFetcher, createFetcher };
