import type { BlobStore } from './protected-file-manifests.js';
import type { FileManifest } from './file-manifest.js';
import type { BlobRemote } from './file-sources.js';

interface UploadResult {
  sent: number;
  skipped: number;
  failed: number;
  state: 'complete' | 'failed' | 'quota';
}

interface FileUploader {
  push(task: {
    scope: string;
    manifest: FileManifest;
    manifestId: string;
    signal?: AbortSignal;
  }): Promise<UploadResult>;
  missingOn(scope: string, ids: string[]): Promise<string[]>;
}

declare const DEFAULT_CONCURRENCY: number;

declare function createUploader(options: {
  blobs: BlobStore;
  remote: BlobRemote;
  concurrency?: number;
  report?: (error: Error) => void;
}): FileUploader;

export { UploadResult, FileUploader, DEFAULT_CONCURRENCY, createUploader };
