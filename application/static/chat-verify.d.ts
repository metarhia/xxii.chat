import type { EntryReader, ParsedEntry } from './chat-entry.js';
import type { Counted, LocalHead } from './chat-heads.js';
import type { ChatItem, ChatSession } from './chat-lists.js';
import type { WireEntry } from './chat-lists.js';
import type { ChatRoster, ChatRosterOptions } from './chat-roster.js';
import type { AccountState } from './account-list.js';
import type { KeyHints } from './list-key-chain.js';

interface ChatVerifyOptions {
  report(error: unknown): void;
  once: ChatRosterOptions['once'];
  isOnline(): boolean;
  quietly<T>(task: Promise<T>): Promise<T | false>;
  copyOf(chat: string): unknown;
  parsedOf: EntryReader;
  isDelivered(current: ChatSession, item: ChatItem): Promise<boolean>;
  joinedAt: ChatRoster['joinedAt'];
  fetchFound: ChatRosterOptions['fetchFound'];
  tell(
    current: ChatSession,
    chat: string,
    seqs?: number[],
    targets?: string[],
  ): void;
  call(current: ChatSession, method: string, args: object): Promise<any>;
  /** The account state of an author; `isFresh` reads it once more. */
  accountOf(
    current: ChatSession,
    userId: string,
    isFresh: boolean,
    scope: string,
  ): Promise<AccountState | null>;
}

interface ChatVerify {
  /**
   * Verifies the signature of a full device of the author that was present
   * in the period the node gave the entry; fails with its `entry/` code.
   */
  checkEntry(
    current: ChatSession,
    chat: string,
    entry: WireEntry,
  ): Promise<ParsedEntry>;
  /** An entry not stored yet, as of now: the present devices. */
  verifyOffered(current: ChatSession, parsed: ParsedEntry): Promise<unknown>;
  /** Opens a sealed body; `null` while its key is missing. */
  openBody: ChatRosterOptions['openBody'];
  verifyItems(
    current: ChatSession,
    chat: string,
    entries: WireEntry[],
  ): Promise<ChatItem[]>;
  receivedBody(
    current: ChatSession,
    chat: string,
    opId: string,
  ): Promise<ChatItem['body']>;
  /** Own and received items of the outbox not yet confirmed, opened. */
  pendingOf(
    current: ChatSession,
    chat: string,
    confirmed?: Set<string>,
  ): Promise<ChatItem[]>;
  countInto(counted: Counted, stored: number): (known: LocalHead) => LocalHead;
  /** Mentions, replies and files of the entries after the read position. */
  countNew(
    current: ChatSession,
    chat: string,
    entries: WireEntry[],
    head: LocalHead,
  ): Promise<Counted>;
  /** Fetches the `keys` entries of these commits; the number learned. */
  fetchKeys(
    current: ChatSession,
    chat: string,
    commits?: string[],
  ): Promise<number>;
  /** Shows again the entries of the chat that waited for a key. */
  reopen(current: ChatSession, chat: string): void;
  /** `chats/keys`, all pages, or `null` without the node. */
  keyHints(current: ChatSession, chat: string): Promise<KeyHints | null>;
  /** Reads and learns the newest stored `keys` entry. */
  learnNewest(
    current: ChatSession,
    chat: string,
    key: { commit: string; seq: number } | null,
  ): Promise<void>;
}

/**
 * The verification of entries: signatures of devices present in their
 * period, keys asked from the node, entries opened.
 */
declare function createChatVerify(options: ChatVerifyOptions): ChatVerify;

export { ChatVerifyOptions, ChatVerify, createChatVerify };
