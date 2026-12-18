import type { EntryType, MemberRole, ParsedEntry } from './chat-entry.js';

/** Unconfirmed entries kept of one device in one chat. */
declare const PER_CHAT: 64;
declare function bounded(): (chat: string, size: number) => boolean;

/**
 * An own entry the node has not confirmed yet, sealed and signed, never
 * `keys` or `members`. `keys`: the own waiting `keys` entry that gives the
 * key it names, or `null`.
 */
interface OfferItem {
  chat: string;
  opId: string;
  text: string;
  keys: string | null;
  /** Changes when the text changes: the entry was sealed anew. */
  shared: number;
}

/**
 * An entry of a linked device, checked; `userId` is its author. A `keys`
 * entry comes only with an entry that names its key.
 */
interface PeerItem {
  chat: string;
  opId: string;
  type: EntryType;
  target: string;
  userId: string;
  text: string;
}

interface GroupMember {
  role: MemberRole;
  since: number;
}

/** What the exchange reads and writes in the worker's lists. */
interface PeerLists {
  /** Own entries the node has not confirmed, oldest first. */
  offers(): Promise<OfferItem[]>;
  keep(
    deviceId: string,
    items: PeerItem[],
    mode?: 'direct' | 'offer' | 'deny',
  ): Promise<string[]>;
  withdrawn(deviceId: string, opId: string): Promise<void>;
  delivered(chat: string, ops: string[]): Promise<void>;
  /** A record of a group's roster as this device verified it. */
  member(chat: string, userId: string): Promise<GroupMember | null>;
  /**
   * Verifies an offered entry as one not stored yet: signed by a full
   * device present in its author's account now; fails with `entry/`.
   */
  verify(parsed: ParsedEntry): Promise<unknown>;
}

/** A linked device as its account lists it now. */
interface PeerDevice {
  userId: string;
  kind: string;
}

interface ChatPeersOptions {
  local(): { userId: string; deviceId: string } | null;
  /** A present device of the account with its kind, or `null`. */
  peerDevice(userId: string, deviceId: string): Promise<PeerDevice | null>;
  isBlocked(userId: string): Promise<boolean>;
  lists: PeerLists;
  /** Hands a frame to the mesh tab: event `peerchat/outbound`. */
  send(device: string, text: string): boolean | void;
  /**
   * Event `peerchat/reach`: a group or direct chat with own entries
   * waiting that no linked device of another account may read; once a
   * minute each, for at most 8 chats at a time.
   */
  reach?(scope: string): void;
  /** Connected to the node: then nothing is asked for. */
  online?(): boolean;
  report?(error: unknown): void;
  now?(): number;
  timers?: {
    set(task: () => void, delay: number): unknown;
    clear(id: unknown): void;
  };
}

interface ChatPeers {
  /** Unit `peerchat`: the devices the mesh reaches now, at most 30. */
  devices(args: {
    devices: { deviceId: string; userId: string }[];
  }): Promise<number>;
  /** Unit `peerchat`: a `sync` frame from a linked device. */
  frame(args: { from: string; text: string }): Promise<boolean>;
  direct(item: OfferItem | { chat: string; cancel: string }): void;
  /** Own items, a roster or blocks changed: offers again after 2 s. */
  changed(chat?: string): void;
  /** After a change of accounts or blocks: drops refused devices. */
  recheck(): Promise<void>;
  close(): void;
}

declare function createChatPeers(options: ChatPeersOptions): ChatPeers;

export {
  PER_CHAT,
  bounded,
  createChatPeers,
  ChatPeers,
  ChatPeersOptions,
  PeerLists,
  PeerDevice,
  OfferItem,
  PeerItem,
  GroupMember,
};
