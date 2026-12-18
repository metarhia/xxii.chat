import type { WatchPage } from './file-watch.js';
import type { FilesUnit } from './file-service.js';
import type { FileSwarm, SwarmMessage } from './file-swarm.js';
import type { FileManifest } from './file-manifest.js';
import type { FileDetails } from './file-details.js';

interface FileViewer {
  manifest: FileManifest;
  details: FileDetails | null;
  readonly copy: { stored: number; complete: boolean; started: boolean };
  keep(): Promise<void>;
  remove(): Promise<void>;
  swarm: FileSwarm;
  stat: { length: number; chunkSize: number; mime: string };
  /** The stored length of a chunk, sealed or open. */
  sizes(index: number): number;
  /** Answers the worker's `stat` and `read` on a port until `cancel`. */
  serve(port: MessagePort): void;
  close(): void;
}

/** Milliseconds buffered after the play position, 0 outside a range. */
declare function budgetOf(video: {
  buffered:
    | TimeRanges
    | {
        length: number;
        start(at: number): number;
        end(at: number): number;
      };
  currentTime: number;
}): number;

/**
 * The file of a watch page in its tab: manifest and details opened with
 * the key of the link, chunks from the swarm with `budget()` of time,
 * the node through the worker, each checked and opened.
 */
declare function createViewer(options: {
  page: WatchPage & { key?: string };
  fetch?: typeof globalThis.fetch;
  budget?(): number;
  give?: boolean;
  announce?(message: SwarmMessage): void;
  onDrop?(id: string): void;
  onProgress?(): void;
}): Promise<FileViewer>;

declare function posterOf(
  page: WatchPage & { key?: string },
  files: Pick<FilesUnit, 'details'>,
): Promise<Uint8Array | null>;

export { FileViewer, budgetOf, posterOf, createViewer };
