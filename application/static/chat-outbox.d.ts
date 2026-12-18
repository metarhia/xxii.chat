import type { PersonalEntry } from './personal-list.js';
import type { LogEntry, LogCopyPage, EntryCopy, Storage } from 'globalstorage';
import type {
  EntryBody,
  ParsedEntry,
  EntryType,
  FileItem,
  RecordRef,
} from './chat-entry.js';
import type { AppendResult, ChatHead, OutgoingFile } from './chat-lists.js';
import type { ChatPeers, OfferItem, PeerLists } from './chat-peers.js';
import type { FileService } from './file-service.js';
import type { AccountState } from './account-list.js';
import type { MembersChange, SealingKey } from './list-key-chain.js';

/**
 * `pending`: waits, or was sent without an answer. `stored`: in the list,
 * kept until the copy holds it. `failed`: refused, kept with its body.
 */
type OutboxState = 'recovering' | 'pending' | 'stored' | 'failed';

/** A `chat-outbox` record, encrypted, in `local:chat-outbox:<userId>`. */
interface OutboxItem {
  opId: string;
  chat: string;
  type: EntryType;
  target: string;
  userId: string;
  deviceId: string;
  /** `null` for received texts. */
  body: EntryBody | null;
  files: OutgoingFile[];
  order: number;
  state: OutboxState;
  /** The signed text; `''` until it is sealed and signed. */
  text: string;
  /** The commit of the key it was sealed with; with `sealer`, the basis. */
  keyId: string;
  /** Sent once: the text never changes after that. */
  attempted: boolean;
  replay?: boolean;
  offered?: boolean;
  bring?: boolean;
  seq: number;
  code: string;
  /**
   * What the pending item waits for, for the person: `chats/disk` (no
   * room on the node), `sync/offline` (no connection), `keys/none` (its
   * key is not available yet) or `chat/blocked` (the contact of the direct
   * chat is blocked); `''` while it goes on. It changes the chat only when
   * it changes.
   */
  waits: string;
  /**
   * Offered by its author's device. A contact's direct entry from
   * another node has `bring` and waits for the own node as well.
   */
  received: boolean;
  /** When the text was set: it changes when the item is sealed anew. */
  shared: number;
  /**
   * Its files sealed on the device, each with a key of its own; `null`
   * until then. The entry is sealed and offered only after them.
   */
  filed: { files: FileItem[]; blobs: string[]; parts: number } | null;
  /** Files of `filed` on the node; until then the item is not sent. */
  staged: boolean;
  /** Not sent before this time, ms: an undoable `delete`. */
  notBefore: number;
  /**
   * Sealed again after `entry/key` or `entry/prior`, at most 3 times. An
   * `about` refused with `entry/prior` fails instead: another leader
   * changed it meanwhile.
   */
  rekeyed: number;
  /**
   * Written by the device itself, not by the person: dropped without a
   * trace when refused.
   */
  auto: boolean;
}

interface OutboxInput {
  opId: string;
  chat: string;
  type: EntryType;
  target?: string;
  userId?: string;
  deviceId: string;
  body?: EntryBody | null;
  files?: OutgoingFile[];
  state?: OutboxState;
  text?: string;
  keyId?: string;
  attempted?: boolean;
  received?: boolean;
  notBefore?: number;
  auto?: boolean;
}

/**
 * P5: sealed on the device before the entry, put to the node before it
 * goes there, released when stored or cancelled.
 */
type OutboxFiles = Pick<FileService, 'seal' | 'stage' | 'release' | 'rebind'>;

/**
 * Why a chat may send nothing now, `''` when it may: `chat/blocked` for a
 * direct chat with a blocked contact, also for items sent before.
 */
type HeldOf = (chat: string) => Promise<string>;

interface ListKeys {
  sealing(change: MembersChange | null): Promise<SealingKey>;
  refused(commit: string): void;
  material(commit: string): Promise<Uint8Array | null>;
}

/**
 * A list that makes its own entries, such as the personal list: an item
 * is sealed by `seal` and sealed again while `basisOf` changes before its
 * first attempt. Items of one target never share a batch. Without keys,
 * files and offers.
 */
interface OutboxSealer {
  basisOf(item: OutboxItem): Promise<string>;
  seal(item: OutboxItem): Promise<string>;
}

interface OutboxOptions {
  storage: Storage;
  userId: string;
  /** Storage scope of the items, `local:chat-outbox:<userId>` by default. */
  scope?: string;
  sealer?: OutboxSealer | null;
  signer(): Promise<{
    state: AccountState;
    deviceId: string;
    signPrivate: CryptoKey;
  }>;
  seenOf(chat: string): Promise<number>;
  /** The key chain of the chat. */
  keysOf(chat: string): Promise<ListKeys>;
  files: OutboxFiles;
  node: {
    online(): boolean;
    append(
      chat: string,
      ops: string[],
    ): Promise<{ results: AppendResult[]; head: ChatHead }>;
  };
  changed(chat: string, seqs?: number[]): void;
  refused?(code: string): void;
  direct?: ChatPeers['direct'];
  remote?(chat: string): string;
  offer?(item: OutboxItem): Promise<boolean>;
  waitingKey?(
    chat: string,
    commit: string,
    deviceId: string,
  ): Promise<string | null>;
  resume?(chat: string): void;
  place?(item: OutboxItem): Promise<void>;
  dropScope?(entity: string, scope: string): Promise<void>;
  /** Awaited after a stored `members` entry, so the roster knows it. */
  stored(chat: string, seqs: number[]): void | Promise<void>;
  /**
   * After `entry/key` or `entry/prior`: learn the newest keys or roster
   * of the chat; the item is then sealed again with the same opId.
   */
  refreshChat(chat: string, code: string): Promise<unknown>;
  /** The verified roster position, or the head's for leaving a request. */
  priorOf?(chat: string, change: MembersChange): Promise<number>;
  heldOf?: HeldOf;
  /** The newest checked node record, sealed into version 3 headers. */
  recordOf?(): Promise<RecordRef | null>;
  report?: (error: Error) => void;
  timers?: {
    set(task: () => void, delay: number): unknown;
    clear(id: unknown): void;
  };
}

/**
 * Items of one chat go in order: sent ones first with their text, then
 * `keys`, then the rest; an item that seals or uploads files, waits for
 * its time or for a temporary error is passed by the ones after it. Up to
 * 4 chats send at once and 2 items seal or upload files. One item is
 * sealed and signed once, its files first, without the node too, so that
 * linked devices show it; it is sealed again only when the key changed
 * before its first attempt, or after `entry/key` on a single node. A permanent refusal marks it
 * failed and the chat goes on; rate, disk and errors of the connection
 * wait for that chat alone.
 */
interface ChatOutbox {
  open(): Promise<void>;
  add(input: OutboxInput): Promise<OutboxItem>;
  /** All that a linked device offers now, checked by `chat-peers.js`. */
  keep: PeerLists['keep'];
  withdrawn: PeerLists['withdrawn'];
  /** Drops received items older than 7 days. */
  expire(): Promise<void>;
  /**
   * Not sent yet, or failed; never a received item, never the founding
   * `members` entry of a chat: such a chat is forgotten instead.
   */
  cancel(chat: string, opId: string): Promise<boolean>;
  /**
   * A failed item waits again; sealed anew when sealing was refused or
   * another text took its id (`chats/conflict`), then under a new id.
   */
  retry(chat: string, opId: string): Promise<boolean>;
  /** Items the copy holds now with their own signed text. */
  confirm(chat: string, opIds: string[], seqs?: number[]): Promise<number>;
  /**
   * Items whose id the copy holds with another text: an own one stays as
   * a failed copy under a new id, a received one goes.
   */
  conflict(chat: string, opIds: string[]): Promise<number>;
  recover(options: {
    chat: string;
    copy: EntryCopy;
    head?: ChatHead;
    deviceId: string;
    before?: number;
    check(): void;
    read(known: number): Promise<LogCopyPage>;
    find(ops: string[]): Promise<LogCopyPage['entries']>;
    parse(entry: LogEntry): Promise<ParsedEntry | PersonalEntry | null>;
    save(before: number): Promise<void>;
  }): Promise<boolean>;
  resume(chat: string): Promise<void>;
  forget(chat: string): Promise<void>;
  /**
   * A failed item is dropped when a later own `about` waits; a new own
   * `about` drops the failed ones it replaces.
   */
  list(chat: string): OutboxItem[];
  /** The newest own `about` still waiting, `''` when none. */
  priorAbout(chat: string): string;
  /**
   * Whether a chat made here is on the node: `''` as far as the device
   * knows, `chat/founding` while its own founding waits and
   * `chat/unfounded` after the node refused it. Until it is stored
   * nothing else of the chat goes: files are sealed but not put to the
   * node, other items wait, and they fail with `chat/unfounded` when it
   * is refused. A comment list answers as its chat.
   */
  foundingOf(chat: string): '' | 'chat/founding' | 'chat/unfounded';
  /** Stored items the copy does not hold yet, of all chats. */
  waiting(): OutboxItem[];
  /** Own items sealed and not taken by the node, oldest first. */
  offers(): OfferItem[];
  pending(chat: string, opId: string): string;
  pendingKey(chat: string, commit: string): string;
  kick(): void;
  /**
   * A new key for the chat, sent without an entry. A new key from
   * `sealing(change)` goes as a `keys` item before the first entry sealed
   * with it, after the `members` item whose change it follows.
   */
  renew(chat: string): Promise<void>;
  reconnected(): void;
  close(): void;
}

declare function createChatOutbox(options: OutboxOptions): ChatOutbox;

export {
  OutboxState,
  OutboxItem,
  OutboxInput,
  OutboxFiles,
  OutboxOptions,
  OutboxSealer,
  ListKeys,
  ChatOutbox,
  createChatOutbox,
};
