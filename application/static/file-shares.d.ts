interface SharedSource {
  from: { chat: string; operation: string };
  files: Record<string, Record<string, unknown> & { blob: string }>;
}

interface LinkAddress {
  hash: string;
  url: string;
  linked: boolean;
}

interface SharedLink extends Omit<LinkAddress, 'linked'> {
  name: string;
  blob: string;
  at: number;
}

interface RecordingShares {
  share(args: { recording: string }): Promise<LinkAddress | null>;
  sharedLink(args: { hash: string }): Promise<LinkAddress | null>;
  sharedLinks(args: { recording: string }): Promise<SharedLink[]>;
  unshare(args: { hash: string }): Promise<boolean>;
  unshareAll(args: { recording: string }): Promise<number>;
}

interface Shares {
  /**
   * A link to the file of a personal record: a `shared` record of its
   * own holds the file, copied by address, and the token; the node links
   * the token hash to that record. `linked` is false while the node is
   * away or the record is not stored yet, and `show` links it again.
   */
  create(entity: string, target: string): Promise<LinkAddress>;
  show(hash: string): Promise<LinkAddress | null>;
  list(after?: string): Promise<{ links: SharedLink[]; next: string | null }>;
  /** False while the node has yet to confirm the withdrawal. */
  withdraw(hash: string): Promise<boolean>;
  /** The links of one file, for the question before it is deleted. */
  linksOf(blob: string): Promise<SharedLink[]>;
  /** The blob of a record's file, or '' without one. */
  blobOf(entity: string, target: string): Promise<string>;
  withdrawFile(blob: string): Promise<number>;
  /** Repeats the unlinks that waited for the node. */
  flush(): Promise<boolean>;
}

/** One page of waiting withdrawals; next is '' after the last. */
interface PendingPage {
  hashes: string[];
  next: string;
}

/** Withdrawals that wait for the node, kept on this device. */
declare function createPending(options: {
  storage: unknown;
  scope(): Promise<string>;
}): {
  add(hash: string): Promise<unknown>;
  remove(hash: string): Promise<boolean>;
  list(cursor?: string): Promise<PendingPage>;
};

declare function createShares(options: {
  personal: {
    sourceOf(entity: string, target: string): Promise<SharedSource | null>;
    mutate(args: object): Promise<unknown>;
    query(args: object): Promise<{
      items: { id: string; value: Record<string, unknown> | null }[];
      next: string | null;
    }>;
  };
  files: { copy(scope: string, file: object): Promise<{ local: string }> };
  node: {
    link(args: {
      digest: string;
      operation: string;
      hash: string;
    }): Promise<unknown>;
    unlink(args: { hash: string }): Promise<unknown>;
  };
  pending: {
    add(hash: string): Promise<unknown>;
    remove(hash: string): Promise<unknown>;
    list(cursor?: string): Promise<PendingPage>;
  };
  scope(): string | Promise<string>;
  now?(): number;
}): Shares;

export { SharedSource, SharedLink, Shares, PendingPage };
export { LinkAddress, RecordingShares };
export { createShares, createPending };
