import type { AboutBody, ChatWriters } from './chat-entry.js';
import type { ChatSession, ChatSummary, WireEntry } from './chat-lists.js';
import type { LocalHead } from './chat-heads.js';
import type { GroupRecord } from './chat-roster.js';

/** A card of the node's catalogue as the device verified it. */
interface CatalogueItem {
  chat: string;
  shown: 'chat' | 'feed';
  /** From the verified founding; until then from the node's `shown`. */
  writers: ChatWriters;
  /** The newest `about` of an owner or admin; null until verified. */
  about: (AboutBody & { op: string }) | null;
}

/** The followed open chats: the personal collection `subscriptions`. */
interface FollowedChats {
  /** Followed chats a page at a time; `next` is null on the last. */
  page(after?: string): Promise<{ chats: string[]; next: string | null }>;
  has(chat: string): Promise<boolean>;
}

interface ChatFollowingOptions {
  session(): ChatSession;
  call(current: ChatSession, method: string, args: object): Promise<any>;
  isOnline(): boolean;
  quietly<T>(task: Promise<T>): Promise<T | false>;
  askOnce<T>(
    current: ChatSession,
    key: string,
    ask: () => Promise<T>,
  ): Promise<T | null>;
  fetchFound(
    current: ChatSession,
    chat: string,
    method: string,
    args: object,
  ): Promise<{ entries: WireEntry[]; head: object }>;
  learnGroup(
    current: ChatSession,
    chat: string,
    entries: WireEntry[],
  ): Promise<void>;
  learnAndFollow(
    current: ChatSession,
    item: { chat: string; head: object; read: null },
  ): Promise<void>;
  isWatched(current: ChatSession, chat: string): boolean;
  readGroup(chat: string): Promise<GroupRecord>;
  readHead(current: ChatSession, chat: string): Promise<LocalHead>;
  groupSummary(
    current: ChatSession,
    head: LocalHead,
  ): Promise<Pick<ChatSummary, 'about'>>;
  /** Without it every open chat is loaded as before. */
  following?: FollowedChats | null;
}

interface ChatFollowing {
  /**
   * Open chats the node shows, `limit` up to 64; cards are read four at
   * a time, each mostly with one read of its roster.
   */
  catalogue(args?: {
    after?: string;
    limit?: number;
  }): Promise<{ items: CatalogueItem[]; next: string | null }>;
  /** Node administrators show or hide a founded open chat. */
  list(args: { chat: string; shown: boolean }): Promise<true>;
  /** An open chat is loaded while it is followed, led or open in a tab. */
  isKept(current: ChatSession, chat: string, head: LocalHead): Promise<boolean>;
  /**
   * Reads each roster and head once per subscription. A failed read can
   * be tried again. Without `chats`, reads all followed chats.
   */
  followed(current: ChatSession, chats?: string[]): Promise<void>;
}

/**
 * Open chats the node shows and those the account follows; the node
 * keeps no list of followers.
 */
declare function createChatFollowing(
  options: ChatFollowingOptions,
): ChatFollowing;

export {
  CatalogueItem,
  FollowedChats,
  ChatFollowingOptions,
  ChatFollowing,
  createChatFollowing,
};
