/** Chunks of one file in a tab, the least used dropped past a limit. */
interface ChunkStore {
  has(index: number): boolean;
  get(index: number): Uint8Array | null;
  set(index: number, chunk: Uint8Array): void;
  indices(): number[];
  count(): number;
}

/**
 * Another viewer of the same file, over a data link of this file only.
 * `get` settles when the signal aborts.
 */
interface SwarmPeer {
  get(index: number, signal: AbortSignal): Promise<Uint8Array | null>;
}

/**
 * What viewers tell each other: a chunk they hold, a chunk they take
 * from the node now, or all they hold.
 */
type SwarmMessage =
  { have: number } | { taking: number } | { full: boolean; indices: number[] };

interface FileSwarm {
  /**
   * A chunk checked against the manifest. `budget` is the time until the
   * player needs it: 0 at the start, after seeking or with a short
   * buffer takes the node at once. Otherwise viewers first, waiting for
   * the one who takes it from the node while the budget, less the time a
   * node fetch takes, allows. An error of the node asks the viewers who
   * hold it before it is given. Callers of one chunk share one request:
   * a caller with less time hurries it, and it stops when the last one
   * leaves. Up to `AHEAD` next chunks come from viewers only. A viewer
   * has `timeFor(size, askTime)` for a chunk; after `SILENT` requests in
   * a row that run out of it, or fail, the viewer is dropped. A request
   * stopped for want of time is not counted.
   */
  get(
    index: number,
    options?: { signal?: AbortSignal; budget?: number },
  ): Promise<Uint8Array>;
  add(id: string, peer: SwarmPeer): void;
  /** A viewer that gave a false chunk is dropped and `onDrop` is told. */
  drop(id: string): void;
  /** The viewers the node lists now; the others are dropped. */
  peers(ids: string[]): void;
  receive(id: string, message: SwarmMessage): boolean;
  /** A held chunk for another viewer; nothing while saving data. */
  serve(index: number): Uint8Array | null;
  state(): { full: boolean; indices: number[] };
  stats: { node: number; peers: number; served: number };
  close(): void;
}

declare const NODE_MS: number;
declare const SILENT: number;

/** Milliseconds for a transfer of `size` bytes after `base`. */
declare function timeFor(size: number, base?: number): number;

declare function createChunkStore(limit?: number): ChunkStore;

declare function createFileSwarm(options: {
  /** Chunk digests from the manifest, in order. */
  ids: string[];
  cached?(index: number): boolean;
  node(
    index: number,
    id: string,
    signal?: AbortSignal,
  ): Promise<Uint8Array | null>;
  /** `false` while saving data: take chunks, give none, tell nothing. */
  give?: boolean;
  announce?(message: SwarmMessage): void;
  onDrop?(id: string): void;
  store?: ChunkStore;
  /** The first guess of a node fetch time, then measured. */
  nodeTime?: number;
  /** The wait for one answer of a viewer before its chunk arrives. */
  askTime?: number;
  /** The stored length of a chunk: a viewer gets more time for more. */
  sizes?(index: number): number;
  now?(): number;
}): FileSwarm;

export {
  ChunkStore,
  SwarmPeer,
  SwarmMessage,
  FileSwarm,
  NODE_MS,
  SILENT,
  timeFor,
  createChunkStore,
  createFileSwarm,
};
