import type { RecoverLists } from './node-history.js';
import type {
  AboutBody,
  ChatMode,
  ChatWriters,
  EntryBodies,
  EntryBody,
  EntryType,
  FileItem,
  MemberRole,
  MembersBody,
  StoredEntry,
  RecordRef,
} from './chat-entry.js';
import type { EntryProofLink, Storage } from 'globalstorage';
import type { ChatPeers, PeerLists } from './chat-peers.js';
import type { ChatDelivery, ChatDeliveryOptions } from './chat-delivery.js';
import type { ChatOutbox } from './chat-outbox.js';
import type { ChatHistory, HistoryStatus } from './chat-history.js';
import type { ChatOrder } from './chat-order.js';
import type { FileRoster } from './file-rights.js';
import type { FileService } from './file-service.js';
import type { AccountCache } from './account-cache.js';
import type { AccountState } from './account-list.js';
import type { KeyChain, KeyHints } from './list-key-chain.js';
import type { KeyPair } from './suite.js';
import type { ChatRequestsHooks } from './chat-requests.js';
import type { ChatFollowing, FollowedChats } from './chat-following.js';

/** An entry of a chat's list as GlobalStorage gives it. */
interface WireEntry extends StoredEntry {
  prev: string;
  skip: string;
  digest: string;
  hash: string;
  salt: string;
}

type PathEntry = WireEntry | EntryProofLink;

interface ChatHead {
  chat: string;
  seq: number;
  hash: string;
  period: number;
  /** Shown entries up to `seq`. */
  shown: number;
}

/**
 * What the node derived for one message, post or card, by `applyEntry` of
 * `chat-states.js`. An erased entry is shown as deleted whatever its state
 * says.
 */
interface ChatState {
  target: string;
  seq: number;
  /** Positions of `edit` entries, ascending. */
  edits: number[];
  /** Position of the `delete` mark, 0 when shown. */
  deleted: number;
  deletedBy: string;
  /** Position of the last `restore`, 0 if none. */
  restored: number;
  /** End of the hour of the target and 5 minutes, ms; 0 when shown. */
  due: number;
  pinned: boolean;
  /** Position of the last `pin` or `unpin`, 0 if none. */
  pinAt: number;
  /** Position of the `end` entry, 0 while open. */
  end: number;
  /** Author's account to the position of its `react` or `vote` entry. */
  react: Record<string, number>;
  vote: Record<string, number>;
}

interface ReadPosition {
  seq: number;
  shown: number;
}

interface AppendResult {
  status: 'stored' | 'duplicate' | 'refused';
  /** 0 when refused. */
  seq: number;
  /** `''` unless refused. */
  code: string;
}

/**
 * `entries` holds the page and the skip paths from `head` down to the
 * page and down to `known`, for `EntryCopy.store` with `head` as trusted.
 * `states` covers the page's messages, posts and cards that have one;
 * `extra` holds the entries those states name outside the page, with
 * their paths from `head`, as far as `pageBytes` allows. In a feed
 * `comments` holds the heads of the comment lists of the page's posts that
 * have comments; elsewhere it is empty.
 */
interface ChatsPage {
  entries: PathEntry[];
  head: ChatHead;
  states: ChatState[];
  extra: PathEntry[];
  comments: ChatHead[];
}

interface HeadItem {
  chat: string;
  head: ChatHead;
  read: ReadPosition;
  /** The other account's read position, direct chats only. */
  peer: number | null;
  /** Own role in a group, otherwise null. */
  role: MemberRole | null;
  /**
   * Position of the `members` entry that added the account, otherwise 0:
   * its author added the person.
   */
  since: number;
  /** Position of the group's newest `members` entry, otherwise 0. */
  roster: number;
  /**
   * The group's newest `about` entry, null if none. In a closed group an
   * owner or admin writes it again with a new key when `seq < roster`.
   */
  about: { op: string; seq: number } | null;
}

/** A picture of an author by its newest `profile` entry in a list. */
interface AuthorPicture {
  userId: string;
  picture: FileItem | null;
  /** The `profile` entry: files are fetched by it. */
  op: string;
}

/** The own picture as a file of the personal list. */
interface OwnProfile {
  file: FileItem | null;
  from: { chat: string; operation: string } | null;
}

/** A member of a group as the node derived it from `members` entries. */
interface GroupMember {
  userId: string;
  role: MemberRole;
  /** Position of the `members` entry that set the role. */
  at: number;
  /** Position of the `members` entry that added the account. */
  since: number;
}

/** Node unit `chats`. */
interface ChatsApi {
  /** Up to `config.chats.batch` texts, in order; a target may be earlier. */
  append(args: {
    chat: string;
    ops: string[];
  }): Promise<{ results: AppendResult[]; head: ChatHead }>;
  /** Newest first by default; `limit` 1 to 128, 50 by default. */
  read(args: {
    chat: string;
    before?: number;
    after?: number;
    limit?: number;
    known?: number;
  }): Promise<ChatsPage>;
  /**
   * The account's chat memberships by scope, 64 per page.
   */
  heads(args: {
    after?: string;
  }): Promise<{ items: HeadItem[]; next: string | null }>;
  /** Up to 64 opIds; unknown ones are left out. Entries come with paths. */
  find(args: {
    chat: string;
    ops?: string[];
    commits?: string[];
  }): Promise<{ entries: PathEntry[]; head: ChatHead }>;
  authors(args: { chat: string; users: string[] }): Promise<{
    entries: PathEntry[];
    profiles: { userId: string; seq: number }[];
    left: string[];
    head: ChatHead;
  }>;
  /** Current states of up to 64 targets, for pages read before a hole. */
  state(args: {
    chat: string;
    targets: string[];
  }): Promise<{ states: ChatState[]; extra: PathEntry[]; head: ChatHead }>;
  /**
   * The preferred key of the chat and a page of its members by
   * `userId` after `after`, each as `[userId, number, public, head]`;
   * `next` is the `after` of the rest, `''` when none is left.
   */
  keys(args: {
    chat: string;
    after?: string;
    limit?: number;
  }): Promise<KeyHints & { next: string }>;
  /**
   * Pinned messages, by the position of their pin from `after`, 64 per
   * page: their states, the messages and the pin entries with paths.
   * `next` is the `after` of the rest, 0 when none is left.
   */
  pins(args: { chat: string; after?: number }): Promise<{
    states: ChatState[];
    entries: PathEntry[];
    next: number;
    head: ChatHead;
  }>;
  /**
   * A group's `members` entries: the newest one below `before` (without it
   * the newest of all) and those its `prior` leads to, down to above
   * `after`, at most 64 a page and as far as `pageBytes` allows, newest
   * first; with paths like `read`. `before - 1` is a `members` entry
   * unless it is at or after the newest one. `next` is the `before` of the
   * rest, 0 when none is left.
   */
  roster(args: {
    chat: string;
    before?: number;
    after?: number;
  }): Promise<ChatsPage & { next: number }>;
  /** Entries with files, newest first; `next` is the `before` to go on. */
  files(args: {
    chat: string;
    before?: number;
    limit?: number;
  }): Promise<{ entries: PathEntry[]; next: number; head: ChatHead }>;
  /** Members of a group by account id after `after`, 256 per page. */
  members(args: { chat: string; after?: string }): Promise<{
    items: GroupMember[];
    next: string | null;
    head: ChatHead;
  }>;
  /** Only forward. */
  mark(args: { chat: string; seq: number }): Promise<ReadPosition>;
  /** `chats/head` and `chats/mark` for the chats of `heads`. */
  subscribe(args: Record<string, never>): Promise<true>;
}

interface ChatsEvents {
  'chats/head': ChatHead;
  /** Own devices; the other account too in direct chats. */
  'chats/mark': { chat: string; userId: string; seq: number };
  /** The account was removed from a group or left it. */
  'chats/removed': { chat: string };
}

/**
 * `confirmed`: in the list. `pending`: in this device's outbox.
 * `failed`: refused, kept until sent again or cancelled. `unconfirmed`:
 * offered by its author's linked device, not yet in the list.
 */
type ItemStatus = 'confirmed' | 'pending' | 'failed' | 'unconfirmed';

/** One verified entry. */
interface ChatItem {
  chat: string;
  seen?: number;
  /** 0 unless confirmed. */
  seq: number;
  period: number;
  opId: string;
  type: EntryType;
  target: string;
  userId: string;
  deviceId: string;
  /** `null` when erased or while its key is missing. */
  body: EntryBody | null;
  status: ItemStatus;
  delivered?: boolean;
  /**
   * A refusal code, `chat/copy` for a failed copy on the other node,
   * or `chat/before-joining` for an entry of a
   * closed group from before the account joined, whose body stays null.
   * Otherwise `''`.
   */
  code: string;
  /** Outbox wait, or `chat/home` or `chat/copy` for the missing server. */
  waits: string;
}

interface ChatPage {
  chat: string;
  /** Direct bases by signed time and id with changes, other lists by seq. */
  items: ChatItem[];
  /** Changes of the items and their targets outside the page. */
  related: ChatItem[];
  head: { seq: number; shown: number; read: number };
  /** Ranges the device could not load now. */
  missing: { first: number; last: number }[];
  /**
   * Entries outside the page in the copy. A page through the newest
   * position has `after: false`, including when a gap fills during the
   * read. Later arrivals come with `chat/changed`.
   */
  more: { before: boolean; after: boolean };
}

/** A file the worker holds already, from `protectedfiles.hold`. */
interface OutgoingFile extends Omit<FileItem, 'blob'> {
  local: string;
}

interface ChatSummary {
  chat: string;
  head: { seq: number; shown: number };
  read: ReadPosition;
  /**
   * 0 in comments: their `head.shown` is the number of comments. Without
   * `chats`, comment lists are left out.
   */
  unread: number;
  /** In the loaded entries after the read position. */
  mentions: number;
  replies: number;
  last: ChatItem | null;
  peer: number | null;
  /** `'rewritten'` when the node's history no longer fits the copy. */
  problem: '' | 'rewritten';
  /**
   * Own role in a chat with a roster; null in other chats, for a follower
   * of an open chat and after `chats/removed`, when the copy stays until
   * `forget`. The mode is in the scope.
   */
  role: MemberRole | null;
  /**
   * The newest `about` of an owner or admin, opened, with the opId of its
   * entry; null in direct chats or before.
   */
  about: (AboutBody & { op: string }) | null;
  /**
   * The `target` of a new `about`: the own one still waiting, else the
   * newest the node holds, `''` for none. On `entry/prior` the item fails
   * and the next save takes the new `prior`.
   */
  prior: string;
  /** From the verified founding entry; `'all'` until it is read. */
  writers: ChatWriters;
  /**
   * Author of the `members` entry that added the account to the group,
   * the account itself for its founder; `''` in other chats or before.
   */
  by: string;
  /** Position of that entry, 0 with `by: ''`. */
  since: number;
  /** Node time of that entry, ms; 0 while the device does not hold it. */
  addedAt: number;
  waiting?: boolean;
  /**
   * Accounts in the verified roster: of an open chat only its owners and
   * admins; 0 in direct chats.
   */
  members: number;
}

/** `members` goes without `prior`: the worker sets it when it appends. */
type SendBody<T extends EntryType> = T extends 'members'
  ? Omit<MembersBody, 'prior'>
  : EntryBodies[T];

/** List methods of the worker unit `chat`, next to its record methods. */
interface ChatListsUnit {
  history(args?: { retry?: boolean }): Promise<HistoryStatus>;
  /** Newest without `before`, `after` or `around`; `limit` up to 100. */
  page(args: {
    chat: string;
    before?: number | string;
    after?: number | string;
    around?: string;
    limit?: number;
  }): Promise<ChatPage>;
  /**
   * Stores the outbox item, then returns; the tab empties its stored
   * draft only after that. Sending, sealing and retries follow alone.
   * The first `members` entry of a `chat:` scope carries its `founding`
   * `{ mode, writers, founder, salt }`, whose `chatIdOf` is the id of the
   * scope; `found` writes it.
   */
  send<T extends EntryType>(args: {
    chat: string;
    type: T;
    target?: string;
    body: SendBody<T>;
    /**
     * For `message` and `post`; `about` takes one, a new `picture`. A kept
     * picture goes as `body.picture` without files: it is held again from
     * the newest `about` and sealed as a file of this entry.
     */
    files?: OutgoingFile[];
    /** Ms the stored item waits before it is sent; `cancel` drops it. */
    delay?: number;
  }): Promise<{ opId: string }>;
  /**
   * A new `chat:` list with the own account as founder and owner: the
   * worker chooses the salt and sends the founding `members` entry; the
   * tab adds the others with `send`. A closed chat takes `writers: 'all'`.
   */
  found(args: {
    mode: ChatMode;
    writers: ChatWriters;
  }): Promise<{ chat: string }>;
  /**
   * The pictures of the named authors in a list, a comment list included,
   * each from the newest `profile` of the account there, asked from the
   * node once per session; only the authors that have one. `picture` is
   * `null` when the person removed it. `chat/profiles` tells newer ones.
   */
  profiles(args: {
    chat: string;
    authors: string[];
  }): Promise<{ items: AuthorPicture[] }>;
  /** A pending item that was not sent yet, or a failed one. */
  cancel(args: { chat: string; opId: string }): Promise<boolean>;
  /** Puts a failed item back in the outbox; `false` when it is not one. */
  retry(args: { chat: string; opId: string }): Promise<boolean>;
  /** Newest first in the loaded entries; `cursor` goes on. */
  search(args: {
    chat?: string;
    text: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ items: ChatItem[]; cursor: string | null }>;
  summary(args: { chats?: string[] }): Promise<{ items: ChatSummary[] }>;
  mark(args: { chat: string; seq: number }): Promise<ReadPosition>;
  /**
   * Pinned messages that are not deleted, by the position of their pin
   * from `after`, 64 per page: from the node first when online, then
   * from the states on the device. `next` is the `after` of the
   * rest, 0 when none is left.
   */
  pins(args: {
    chat: string;
    after?: number;
  }): Promise<{ items: ChatItem[]; next: number }>;
  files(args: {
    chat: string;
    before?: number;
    limit?: number;
  }): Promise<{ items: ChatItem[]; next: number }>;
  /** Members of a group by account id from the node, 256 a page. */
  members(args: { chat: string; after?: string }): Promise<{
    items: GroupMember[];
    next: string | null;
  }>;
  /** The member record of a group this device verified, null for others. */
  member(args: {
    chat: string;
    userId: string;
  }): Promise<{ role: string; since: number } | null>;
  /** Removes the copy, states, outbox and the keys of the chat. */
  forget(args: { chat: string }): Promise<true>;
  catalogue: ChatFollowing['catalogue'];
  list: ChatFollowing['list'];
}

interface ChatListsEvents {
  'chat/changed': {
    reset?: boolean;
    chat: string;
    head: { seq: number; shown: number; read: number };
    /** Confirmed positions, including ones first stored in a roster proof. */
    seqs: number[];
    /** OpIds of messages, posts and cards whose state changed. */
    targets: string[];
    /** Pending, failed and unconfirmed items of the chat now. */
    pending: ChatItem[];
    related?: ChatItem[];
  };
  'chat/summary': { items: ChatSummary[] };
  'chat/progress': HistoryStatus;
  /** Newer `profile` entries of a list, as they come. */
  'chat/profiles': { chat: string; items: AuthorPicture[] };
}

type PeerFrame =
  | { t: 'hello' }
  | { t: 'direct'; entry: string; keys: string | null }
  | { t: 'direct'; cancel: string }
  | { t: 'ack'; ops: string[] }
  | {
      t: 'offer';
      round: number;
      items: { entry: string; keys: string | null }[];
      last?: true;
    };

/** Worker unit `peerchat` for the tab that runs the mesh. */
interface PeerChatUnit {
  devices(args: {
    devices: { deviceId: string; userId: string }[];
  }): Promise<number>;
  frame(args: { from: string; text: string }): Promise<boolean>;
}

interface PeerChatEvents {
  'peerchat/outbound': { device: string; text: string };
  'peerchat/reach': { scope: string };
}

/**
 * The session of the unlocked account, `current` of every part of the
 * lists; its maps are caches of the session and go at `close`.
 */
interface ChatSession {
  userId: string;
  deviceId: string;
  closed: boolean;
  chain: KeyChain;
  outbox: ChatOutbox;
  delivery: ChatDelivery | null;
  order: ChatOrder;
  history: ChatHistory;
  storageOnly: boolean;
  busy: number;
  inflight: Map<string, Promise<unknown>>;
  /** The watch starts when a page arrives. Until then its time is null. */
  watched: Map<string, number | null>;
  /** Role and roster reads in progress or answered for this subscription. */
  asked: Set<string>;
  /** Key commitments the node has answered for this subscription. */
  askedKeys: Set<string>;
  /** Known pictures by list, at most 256 lists. */
  profiles: Map<
    string,
    { items: Map<string, AuthorPicture & { seq: number }>; asked: Set<string> }
  >;
  /** Lists whose own `profile` is being checked. */
  profiling: Set<string>;
}

/** Options of the worker's lists; one instance, a session per account. */
interface ChatListsOptions {
  storage: Storage;
  broadcast(event: string, data: unknown): void;
  /** The node connection, `null` or not `active` when offline. */
  client(): { active: boolean } | null;
  account(): Promise<{ userId: string; deviceId: string } | null>;
  signer(): Promise<{
    state: AccountState;
    deviceId: string;
    signPrivate: CryptoKey;
  }>;
  /** P5: outgoing files and the files of stored entries. */
  files: Pick<
    FileService,
    | 'claim'
    | 'copy'
    | 'blobOf'
    | 'seal'
    | 'stage'
    | 'release'
    | 'forget'
    | 'want'
  >;
  /** `ChatPeers.changed`: `chat` when its head moved, else the outbox. */
  changed?: ChatPeers['changed'];
  direct?: ChatPeers['direct'];
  remote?: ChatDeliveryOptions['remote'];
  nodes?: ChatDeliveryOptions['nodes'];
  place?(
    item: Parameters<FileService['place']>[0],
    guest: boolean,
  ): Promise<unknown>;
  /** The checked account lists of others (X1), for the key chain. */
  accounts: AccountCache;
  /** The own account key pair of a number, from the own seeds. */
  pairOf(number: number): Promise<KeyPair>;
  /** The node record sealed into entries (`NodeHistory.newest`). */
  recordOf?(): Promise<RecordRef | null>;
  nodeName?(): Promise<string>;
  /**
   * `''`, or what holds the chat: `chat/blocked` for the direct chat of a
   * blocked contact, which `send` refuses and where no key is made or
   * given and nothing is sealed; `keys/none` while the blocks are read.
   * Groups are never held. `''` by default.
   */
  blockOf?(chat: string): Promise<string>;
  /**
   * The own picture for the lists: `null` while it is not known or when
   * the profile stays local. A removal gives `file: null` immediately. The
   * worker writes a `profile` right after an own message where the list
   * lacks it or shows another one.
   */
  ownProfile?(): Promise<OwnProfile | null>;
  /**
   * R1: a group that a stranger added is not read before it is accepted.
   * Without it every group is read.
   */
  requests?: ChatRequestsHooks | null;
  /** `chats/head` of the account's personal list, for `personal-sync.js`. */
  personalHead?(head: unknown): void;
  /** Without it every open chat is loaded as before. */
  following?: FollowedChats | null;
  report?(error: unknown): void;
}

interface ChatLists {
  /** Methods of the worker unit `chat`. */
  api: ChatListsUnit;
  /** What the exchange with linked devices and `file-rights.js` use. */
  peer: PeerLists & FileRoster;
  /** Opens the session of the unlocked account. */
  start(): Promise<void>;
  /** Lock: drops listeners, timers, keys and caches of the session. */
  close(): Promise<void>;
  /** Another account: the new session, then what `reconnected` does. */
  restart(): Promise<void>;
  /** Each sign-in renews delivery for memberships, open and followed chats. */
  reconnected(): Promise<void>;
  recover: RecoverLists;
  /** `account/head` of another account: its chats check it again. */
  accountMoved(userId: string, head: string): Promise<void>;
  /** A change of own devices renews the session and its subscriptions. */
  membershipChanged(): Promise<void>;
  /**
   * `accepted-groups`, contacts or direct chats changed: an accepted
   * request is read, and a waiting one is shown in its place.
   */
  requestsChanged(): Promise<void>;
  /** Reopens entries that waited for a key. */
  copiesChanged(): Promise<void>;
  /** A block began or ended: the waiting outbox items are tried again. */
  blocksChanged(): Promise<void>;
  /** Followed chats changed; without `chats` all are read again. */
  followedChanged(chats?: string[]): Promise<void>;
  /**
   * The file key from a verified entry in the copy or a received entry
   * awaiting confirmation. Returns 32 bytes for an encrypted file, an
   * empty array for an open file and null for a missing or unreadable
   * entry or a different blob. Never asks the node for the entry.
   */
  fileKeyOf(
    chat: string,
    opId: string,
    blob: string,
  ): Promise<Uint8Array | null>;
  local(): { userId: string; deviceId: string } | null;
}

declare function createChatLists(options: ChatListsOptions): ChatLists;

export {
  GroupMember,
  WireEntry,
  PathEntry,
  ChatHead,
  ChatState,
  ReadPosition,
  AppendResult,
  ChatsPage,
  HeadItem,
  ChatsApi,
  ChatsEvents,
  ItemStatus,
  ChatItem,
  ChatPage,
  OutgoingFile,
  ChatSummary,
  AuthorPicture,
  OwnProfile,
  SendBody,
  ChatListsUnit,
  ChatListsEvents,
  PeerFrame,
  PeerChatUnit,
  PeerChatEvents,
  ChatListsOptions,
  ChatSession,
  ChatLists,
  createChatLists,
};
