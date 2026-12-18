import type { FileManifest } from './file-manifest.js';

interface OpenedManifest {
  manifest: FileManifest;
  /** The key of this one file; `null` for an open file. */
  fileKey: Uint8Array | null;
  /** Length of the stored text, counted against the bound of 8 MiB. */
  bytes: number;
}

/**
 * Opened manifests by digest, the least used dropped past 8 MiB of their
 * text, and one index from chunk digest to file, bounded in number. It
 * keeps no rights: the caller checks the chat and entry first.
 */
interface FileCatalog {
  /**
   * A manifest opened before, only with the key it was opened with:
   * another key, or none for a sealed one, fails `file/no-key`.
   */
  get(blob: string, fileKey?: Uint8Array | null): OpenedManifest | null;
  /** `file/no-key` when the key does not open a sealed manifest. */
  open(
    blob: string,
    text: string,
    fileKey?: Uint8Array | null,
  ): Promise<OpenedManifest>;
  /** The file and index of a chunk of a manifest opened before. */
  chunk(id: string): { blob: string; index: number } | null;
  forget(blob: string): void;
}

declare function createCatalog(): FileCatalog;

export { OpenedManifest, FileCatalog, createCatalog };
