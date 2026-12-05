import type { BlobStore } from './protected-file-manifests.js';
import type { FileManifest, FileMedia, KeyLookup } from './file-manifest.js';
import type { ByteSource } from './file-stream.js';
import type { OpenedManifest } from './file-catalog.js';
import type { ScopeStore } from './scope-store.js';

interface FileSession {
  scope: string;
  userId: string;
  deviceId: string;
  store: Pick<ScopeStore, 'commit' | 'query' | 'subscribe'>;
  keyring: KeyLookup;
  signal?: AbortSignal;
  kick?: () => unknown;
}

interface FileInput {
  name: string;
  mime: string;
  kind?: FileMedia['kind'];
  width?: number;
  height?: number;
  duration?: number;
  size?: number;
}

declare function mediaOf(input: FileInput): FileMedia;
declare function publish(
  session: FileSession,
  blobs: BlobStore,
  manifest: FileManifest,
  signal?: AbortSignal,
): Promise<string>;
declare function ingest(task: {
  session: FileSession;
  blobs: BlobStore;
  source: ByteSource;
  input: FileInput;
  chunkSize?: number;
  base?: OpenedManifest | null;
  signal?: AbortSignal;
  onProgress?: (progress: { count: number; bytes: number }) => void;
}): Promise<{ manifest: FileManifest; manifestId: string }>;

export { FileSession, FileInput, mediaOf, publish, ingest };
