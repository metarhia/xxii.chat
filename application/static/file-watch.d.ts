import type { WatchCache } from './file-service.js';

type WatchPage =
  | { blob: string; token: string; details: string }
  | { chat: string; operation: string; blob: string; details: string };

interface WatchNode {
  get(
    chat: string,
    id: string,
    options: {
      operation: string;
      limit: number;
      signal: AbortSignal;
      onWait(): void;
    },
  ): Promise<Uint8Array | null>;
  linked(
    token: string,
    id: string,
    options: { limit: number; signal: AbortSignal; onWait(): void },
  ): Promise<Uint8Array | null>;
}

declare const RANGE: string;

declare function isWatchFileUrl(url: URL, origin?: string): boolean;

/** The plain range of the page's file, or a sealed blob of it by id. */
declare function watchFileUrl(blob: string, id?: string): string;

declare function readWatchBlob(
  page: WatchPage,
  id: string,
  node: WatchNode | null,
  cache?: WatchCache,
  requested?: AbortSignal,
): Promise<Uint8Array | null>;

/**
 * Serves only a watch page that names the file. A blob comes from the
 * copy or the node by the page's token or entry. A busy node answers with
 * `blob/busy`. A range asks the page over a port posted as `RANGE`:
 * `stat` gives length, chunk size and type, `read` a plain chunk, the
 * first of a range `urgent`. `local` may answer from the cache first.
 */
declare function serveWatchFile(
  request: Request,
  url: URL,
  options: {
    clientId: string;
    nodeBlobs: WatchNode;
    watch?(page: WatchPage): Promise<WatchCache>;
    local?(
      page: WatchPage,
      request: Request,
      options: { contentType: string },
    ): Promise<Response | null>;
    clients?: { get(id: string): Promise<unknown> };
    waitUntil?(task: Promise<unknown>): void;
  },
): Promise<Response>;

export { WatchPage, WatchNode };
export { RANGE, isWatchFileUrl, watchFileUrl };
export { readWatchBlob, serveWatchFile };
