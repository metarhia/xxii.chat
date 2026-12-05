import type { BlobStore } from './protected-file-manifests.js';
import type { FileRef } from './file-operation.js';
import type { FileManifest } from './file-manifest.js';
import type { FileEntry } from './file-retention.js';
import type { KeyLookup } from './file-manifest.js';

interface OpenedManifest {
  manifest: FileManifest;
  id: string;
}

interface FileView {
  fileId: string;
  rev: number;
  manifestId: string;
  state: string;
  name: string;
  mime: string;
  kind: string;
  width?: number;
  height?: number;
  duration?: number;
  length: number;
  at: number;
  chunks: number;
  present: number;
  localBytes: number;
  complete: boolean;
}

interface FileCatalog {
  refs(): Promise<FileRef[]>;
  open(ref: FileRef): Promise<OpenedManifest | null>;
  load(): Promise<{
    items: OpenedManifest[];
    pending: FileRef[];
    entries: FileEntry[];
  }>;
  files(): Promise<{
    files: FileView[];
    pending: FileRef[];
    entries: FileEntry[];
    items: OpenedManifest[];
  }>;
  presence(manifest: FileManifest): {
    chunks: number;
    present: number;
    bytes: number;
  };
  viewOf(manifest: FileManifest, manifestId: string): FileView;
}

declare const PAGE: number;
declare const MAX_REFS: number;

declare function chunkEntries(manifest: FileManifest): string[];
declare function createCatalog(options: {
  scope: string;
  query(args: { entity: string; limit: number; after?: string }): Promise<{
    items: Array<{ id: string; value: unknown }>;
    next?: string | null;
  }>;
  blobs: BlobStore;
  keyring: KeyLookup;
  hasBody(id: string): boolean;
  onManifest?(id: string, manifest: FileManifest): void;
  skip?(): Set<string>;
}): FileCatalog;

export {
  OpenedManifest,
  FileView,
  FileCatalog,
  PAGE,
  MAX_REFS,
  chunkEntries,
  createCatalog,
};
