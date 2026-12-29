import type { ChatChanges } from './chat-changes.js';
import type { ChatHeads, ChatHeadsOptions } from './chat-heads.js';
import type { ChatListsOptions, ChatListsUnit } from './chat-lists.js';
import type { ChatSession } from './chat-lists.js';
import type { ChatRoster, ChatRosterOptions } from './chat-roster.js';
import type { ChatVerify } from './chat-verify.js';

interface ChatPagesOptions {
  files: ChatListsOptions['files'];
  report(error: unknown): void;
  once: ChatRosterOptions['once'];
  session(): ChatSession;
  call: ChatHeadsOptions['call'];
  isOnline(): boolean;
  quietly<T>(task: Promise<T>): Promise<T | false>;
  copyOf(chat: string): unknown;
  readWindow: ChatHeadsOptions['readWindow'];
  storedAt: ChatRosterOptions['storedAt'];
  /** Raised by `forget`: loads that began before it write nothing. */
  epochOf(current: ChatSession, chat: string): number;
  writing<T>(
    current: ChatSession,
    chat: string,
    epoch: number,
    task: () => Promise<T>,
  ): Promise<T | null>;
  readHead: ChatHeadsOptions['readHead'];
  changeHead: ChatHeadsOptions['changeHead'];
  eachHead: ChatHeadsOptions['eachHead'];
  tell: ChatHeads['tell'];
  /** Loads while the head is ahead of the copy, again later on failure. */
  follow(current: ChatSession, chat: string): Promise<void>;
  dropReceipt(
    current: ChatSession,
    chat: string,
    opId: string,
  ): Promise<boolean>;
  nodeHead: ChatHeads['nodeHead'];
  learnComments: ChatHeads['learnComments'];
  learnGroup: ChatRoster['learnGroup'];
  checkEntry: ChatVerify['checkEntry'];
  fetchKeys: ChatVerify['fetchKeys'];
  guard(current: ChatSession): () => Promise<void>;
  verifyItems: ChatVerify['verifyItems'];
  pendingOf: ChatVerify['pendingOf'];
  countInto: ChatVerify['countInto'];
  countNew: ChatVerify['countNew'];
  readState: ChatChanges['readState'];
  learnChanges: ChatChanges['learnChanges'];
  refusedOf: ChatChanges['refusedOf'];
  keepAllowed: ChatChanges['keepAllowed'];
  pinnedStates: ChatChanges['pinnedStates'];
}

interface ChatPages {
  historyPage(
    current: ChatSession,
    chat: string,
    args: { before: number; limit: number },
  ): Promise<number | false | 'repeat'>;
  /** Calls a node method that returns entries and stores them. */
  fetchFound: ChatRosterOptions['fetchFound'];
  /** One window of the chat from the node, once at a time per window. */
  loadPage(
    current: ChatSession,
    chat: string,
    args: { before?: number; after?: number; limit: number },
  ): Promise<unknown>;
  /** Loads the entries at these positions, the outbox's confirmed ones. */
  loadStored(current: ChatSession, chat: string, seqs: number[]): Promise<void>;
  /** After a reconnect: loads what the outbox waits to see confirmed. */
  confirmWaiting(current: ChatSession): Promise<void>;
  /** The newest `limit` entries from the node; `false` offline. */
  refreshNewest(
    current: ChatSession,
    chat: string,
    limit: number,
  ): Promise<unknown>;
  entryAt: ChatHeadsOptions['entryAt'];
  verifiedAt: ChatRosterOptions['verifiedAt'];
  pendingChanges: ChatHeadsOptions['pendingChanges'];
  page: ChatListsUnit['page'];
  pins: ChatListsUnit['pins'];
  search: ChatListsUnit['search'];
  listFiles: ChatListsUnit['files'];
}

/** Default number of entries in a window. */
declare const PAGE: number;

/** Most targets or operations asked or learned at once. */
declare const MAX_TARGETS: number;

/**
 * The entries of chats: fetched from the node in pages and kept in the
 * copy, verified and learned, read back as windows, pins, search results
 * and lists of files.
 */
declare function createChatPages(options: ChatPagesOptions): ChatPages;

export { ChatPagesOptions, ChatPages, PAGE, MAX_TARGETS, createChatPages };
