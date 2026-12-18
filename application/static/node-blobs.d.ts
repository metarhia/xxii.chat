interface BlobConnection {
  active: boolean;
  load(unit: string): Promise<unknown>;
  api: Record<string, any>;
}

type PutResult = 'stored' | 'duplicate';

/**
 * Transfers of the node unit `blob`. A write names the chat and the
 * operation the blob belongs to; `duplicate` means the node has the
 * bytes and no byte was sent. An error has `away: true` when the node
 * or the connection failed, not this device. `blob/busy` is waited out
 * with a growing pause; a transfer that outlives its token goes on with
 * a new one from where it stopped. Every token is released.
 */
interface NodeBlobs {
  available(): boolean;
  /** The node can be asked by a link, signed in or not. */
  reachable(): boolean;
  putBytes(
    chat: string,
    operation: string,
    id: string,
    bytes: Uint8Array,
    /** `op`: the signed entry that names the file. */
    options?: { signal?: AbortSignal; op?: string },
  ): Promise<PutResult>;
  /**
   * `blob/copy`: the entry `operation` of `chat` holds `ids` (at most 512)
   * that the entry `from` holds, which the account may read; no byte is
   * sent. Every refusal of the source is `protected/missing`.
   */
  copy(
    chat: string,
    operation: string,
    from: { chat: string; operation: string },
    ids: string[],
    options?: { signal?: AbortSignal },
  ): Promise<boolean>;
  /**
   * `null` when the node lacks it. `operation` is the opId of the entry
   * that names the file.
   */
  get(
    chat: string,
    id: string,
    options: {
      operation?: string;
      limit: number;
      signal?: AbortSignal;
      onWait?: () => void;
    },
  ): Promise<Uint8Array | null>;
  /**
   * Reads blob `id` by the token of a link (`files/linked`), also without
   * an account on a public node. `null` for an unknown, withdrawn or
   * foreign token or id alike.
   */
  linked(
    token: string,
    id: string,
    options: { limit: number; signal?: AbortSignal; onWait?: () => void },
  ): Promise<Uint8Array | null>;
  /** Lets a link token read an own entry's file; repeats do no harm. */
  link(args: {
    digest: string;
    operation: string;
    hash: string;
  }): Promise<unknown>;
  /** Ends a link; an unknown hash is no error. */
  unlink(args: { hash: string }): Promise<unknown>;
  /** Removes drafts of the transit namespace last written before then. */
  collect(draftsBefore: number): Promise<void>;
}

declare function createNodeBlobs(options: {
  connection(): BlobConnection | null;
  /** Any open connection to the node, for reads by link; `connection`. */
  guest?(): BlobConnection | null;
  storage: import('globalstorage').Storage;
  report?(error: Error): void;
}): NodeBlobs;

export { BlobConnection, PutResult, NodeBlobs, createNodeBlobs };
