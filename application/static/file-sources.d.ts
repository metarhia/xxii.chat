import type { FileEntry } from './file-service.js';

declare const PEER_WAIT_MS: number;

/** A named file of an entry, or a file by link token. */
type SourceRoute = Partial<FileEntry> & { token?: string };

interface SourcePeer {
  get(
    route: SourceRoute,
    id: string,
    signal: AbortSignal,
  ): Promise<Uint8Array | null>;
  refuse?(route: SourceRoute, id: string): void;
}

interface SharedRequest<D, T> {
  key: unknown;
  data: D;
  controller: AbortController;
  count: number;
  promise: Promise<T>;
}

/**
 * Requests under way by key. Each caller joins with its own signal; the
 * task stops only when the last one leaves, and is forgotten then, so a
 * later caller starts it again.
 */
interface SharedRequests<K, D, T> {
  get(key: K): SharedRequest<D, T> | null;
  start(
    key: K,
    data: D,
    task: (signal: AbortSignal, data: D) => Promise<T>,
  ): SharedRequest<D, T>;
  join(request: SharedRequest<D, T>, signal?: AbortSignal): Promise<T>;
}

declare function createShared<K, D, T>(): SharedRequests<K, D, T>;

/**
 * One function that gives a blob checked by its digest. With `wait` 0
 * (start, seeking, short buffer) the node first, then peers; else peers
 * for up to `wait`, then the node. Busy, limited or missing on the node
 * still asks the peers before its error is given: `file/unavailable`
 * when none has the blob, with `away` true when the node was not asked. Requests under way are
 * shared by id: only the bytes, never a refusal of another route, and
 * the last caller who leaves stops it.
 */
declare function createSources(options: {
  node(
    route: SourceRoute,
    id: string,
    options: { signal: AbortSignal; onWait?(): void },
  ): Promise<Uint8Array | null>;
  peers?(route: SourceRoute): SourcePeer[];
}): (
  route: SourceRoute,
  id: string,
  options?: { signal?: AbortSignal; wait?: number; onWait?(): void },
) => Promise<Uint8Array>;

export { PEER_WAIT_MS, SourceRoute, SourcePeer, createSources };
export { SharedRequest, SharedRequests, createShared };
