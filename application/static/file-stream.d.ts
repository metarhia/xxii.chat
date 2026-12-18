import type { FileManifest } from './file-manifest.js';

/**
 * Reads `start` to `end` of a file, fetching and opening only the chunks
 * that cover it, `ahead` of them in advance. `fileKey` is `null` for a
 * plain file.
 */
declare function readFile(options: {
  fileKey: Uint8Array | null;
  manifest: FileManifest;
  fetch(index: number, id: string): Promise<Uint8Array>;
  start?: number;
  end?: number;
  ahead?: number;
  signal?: AbortSignal;
}): AsyncGenerator<Uint8Array, void, undefined>;

export { readFile };
