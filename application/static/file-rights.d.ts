type LinkedPeer = { userId: string; kind: 'full' | 'storage' };

interface FileRoster {
  /** The role and the joining position from the verified roster. */
  member(
    chat: string,
    userId: string,
  ): Promise<{ role: string; since: number } | null>;
  /** The position of a stored, verified entry; `null` when unknown. */
  seqOf(chat: string, operation: string): Promise<number | null>;
}

/**
 * May a linked device of `userId` get the file `blob` of the entry
 * `operation` of `scope`? A group asks the verified roster; in a closed
 * group the files of an entry written before the account joined are
 * refused, even when a later entry names the same file. Files are never
 * given for a bare digest.
 */
declare function createFileRights(options: {
  local(): { userId: string; deviceId: string } | null;
  lists(): FileRoster | null;
  /** The device in the account state of `userId`; `null` when not there. */
  peerOf(userId: string, device: string): Promise<LinkedPeer | null>;
  isBlocked(userId: string): Promise<boolean>;
  /** A file of an own entry not stored yet goes to whoever gets the entry. */
  isPending(entry: {
    chat: string;
    operation: string;
    blob?: string;
  }): Promise<boolean>;
}): (link: {
  device: string;
  userId: string;
  scope: string;
  operation: string;
  blob: string;
}) => Promise<boolean>;

export { FileRoster, createFileRights };
