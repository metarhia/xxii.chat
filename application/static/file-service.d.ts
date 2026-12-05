import type { BlobStore } from './protected-file-manifests.js';
import type { FileView } from './file-catalog.js';
import type { FileManifest } from './file-manifest.js';
import type { FileInput, FileSession } from './file-ingest.js';
import type { FileMesh } from './protected-file-links.js';
import type {
  FileSettings,
  InteractiveProfile,
  SettingsPatch,
} from './file-settings.js';
import type { BlobRemote } from './file-sources.js';
import type { ByteSource } from './file-stream.js';
import type { DownloadResult } from './file-fetch.js';
import type { Device } from './file-retention.js';

type FileStatus =
  | 'complete'
  | 'partial'
  | 'remote'
  | 'fetching'
  | 'unavailable'
  | 'quota';

interface FileListItem extends FileView {
  status: FileStatus;
  progress: Record<string, unknown> | null;
}

interface AddArguments extends FileInput {
  expected?: { userId: string; deviceId: string };
  source: ByteSource;
  chunkSize?: number;
  replaces?: string;
  publication?: string;
  signal?: AbortSignal;
}

interface FileService {
  open(): Promise<unknown>;
  blobs: BlobStore;
  state(): Promise<Record<string, unknown>>;
  list(args?: { kind?: string; limit?: number }): Promise<{
    items: FileListItem[];
    pending: number;
  }>;
  add(args: AddArguments): Promise<{
    fileId: string;
    rev: number;
    length: number;
    manifestId: string;
  }>;
  fetch(args: {
    fileId: string;
    signal?: AbortSignal;
  }): Promise<DownloadResult>;
  cancel(args: { fileId: string }): Promise<{ cancelled: boolean }>;
  range(
    fileId: string,
    start: number,
    end: number,
    signal?: AbortSignal,
  ): AsyncGenerator<Uint8Array, void, undefined>;
  describe(fileId: string): Promise<{ manifest: FileManifest; view: FileView }>;
  serveLocal(
    fileId: string,
    request: Request,
    options?: {
      contentType?: string;
      waitUntil?: (lifetime: Promise<void>) => void;
    },
  ): Promise<Response | null>;
  remove(args: { fileId: string }): Promise<{
    fileId: string;
    rev: number;
    manifestId: string;
  }>;
  evict(args: { fileId: string; explicit?: boolean }): Promise<{
    evicted: number;
    refused: Array<{ id: string; reason: string }>;
    needsConfirmation: boolean;
    warnings: string[];
  }>;
  collect(): Promise<{
    removed: number;
    remoteRemoved: number;
    kept: { live: number; young: number };
    tombstones: { ready: number; waiting: number };
  }>;
  configure(patch?: SettingsPatch): Promise<FileSettings>;
  settings(): FileSettings;
  referenced(): Promise<{ scope: string; ids: Set<string> } | null>;
  notify(reset?: boolean): Promise<void>;
  kick(): Promise<void>;
  reconcile(): Promise<void>;
  current(): Promise<unknown>;
  pass(): Promise<void>;
  maxLength: number;
}

declare function createFileService(options: {
  scope(): FileSession | null;
  storage: import('globalstorage').Storage;
  remote?: BlobRemote | null;
  mesh?: FileMesh | null;
  broadcast?: (name: string, data: unknown) => void;
  report?: (error: Error) => void;
  now?: () => number;
  devices?: () => Device[];
  profile?: () => InteractiveProfile | Promise<InteractiveProfile>;
}): FileService;

declare function readFileSettings(
  storage: import('globalstorage').Storage,
  scope: string,
  userId: string,
): Promise<FileSettings>;

export {
  readFileSettings,
  FileStatus,
  FileListItem,
  AddArguments,
  FileService,
  createFileService,
};
