import type {
  FileKeyRef,
  FileManifest,
  FileMedia,
  KeyLookup,
} from './file-manifest.js';
import type { SealedChunk } from './file-chunks.js';
import type { KeyRef } from './keyring.js';

type ByteSource = AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>;

interface FileWriter {
  fileId: string;
  key: FileKeyRef;
  write(source: ByteSource): AsyncGenerator<SealedChunk, void, undefined>;
  finish(extra?: { at?: number }): Promise<FileManifest>;
  count(): number;
}

declare function chunksOf(
  source: ByteSource,
  size: number,
): AsyncGenerator<Uint8Array, void, undefined>;
declare function createFileWriter(options: {
  keyring: KeyLookup;
  scope: string;
  owner: string;
  media: FileMedia;
  ref?: KeyRef;
  chunkSize?: number;
  rev?: number;
  parent?: string | null;
  fileId?: string;
  salt?: Uint8Array;
}): FileWriter;
declare function readFile(options: {
  keyring: KeyLookup;
  manifest: FileManifest;
  fetch(index: number, id: string): Promise<Uint8Array>;
  start?: number;
  end?: number;
  ahead?: number;
  signal?: AbortSignal;
}): AsyncGenerator<Uint8Array, void, undefined>;

export { ByteSource, FileWriter, chunksOf, createFileWriter, readFile };
