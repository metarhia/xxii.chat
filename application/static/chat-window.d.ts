import type { ChatItem, ChatListsEvents, ChatListsUnit } from './chat-lists.js';

type Entity =
  | 'message'
  | 'post'
  | 'call'
  | 'recording'
  | 'note'
  | 'file'
  | 'reaction'
  | 'vote';

interface Place {
  /** `chat`, `comments` or `direct`. */
  kind: string;
  /** The tab's id: the chat's scope, or the conversation id of a direct. */
  chat: string;
  /** The post's opId of a comments list, otherwise `''`. */
  post: string;
  /** Messages are posts: the chat is a feed and this is not comments. */
  isFeed: boolean;
}

/**
 * A message, post or card with its changes folded in, in the record shape
 * that `chat.js` and the timeline read. `seq` is 0 unless confirmed. A
 * `members` or `about` entry is a `note` with `type`, `add`, `remove` and
 * `name`; an unreadable `about` has the name `''`. A change not confirmed
 * yet counts only where `changeAllowed` allows it: a delete of a moderator
 * hides the message at once, a restore counts from the deleting account.
 */
interface WindowRecord {
  author: string;
  device: string;
  seq: number;
  order: number;
  status: ChatItem['status'];
  delivered?: boolean;
  code: string;
  waits: string;
  timestamp: number;
  deleted?: number;
  deletedBy?: string;
  /** Last moment the node accepts `restore`, ms; 0 while unknown. */
  due?: number;
  /** The opId of the `delete` entry. */
  mark?: string;
  markStatus?: string;
  unreadable?: boolean;
  [field: string]: unknown;
}

interface ChatWindowOptions {
  api: Pick<ChatListsUnit, 'page'> | null;
  scope: string;
  /** Messages, posts and cards kept, 500 by default. */
  limit?: number;
  /** The chat is shown as a feed: its messages are posts. */
  isFeed?: boolean;
}

declare const PAGE: 100;

declare class ChatWindow {
  constructor(options: ChatWindowOptions);
  /** A window over the given items, for search results and file lists. */
  static of(scope: string, items: ChatItem[], isFeed?: boolean): ChatWindow;
  readonly scope: string;
  readonly chat: string;
  readonly post: string;
  /** Its messages are posts; a window opened before is reopened. */
  readonly isFeed: boolean;
  head: { seq: number; shown: number; read: number };
  /** Confirmed positions of the loaded range. */
  first: number;
  last: number;
  more: { before: boolean; after: boolean };
  missing: { first: number; last: number }[];
  problem: '' | 'rewritten';
  loaded: boolean;
  readonly size: number;
  keys(entity: Entity): IterableIterator<string>;
  get(id: string): WindowRecord | null;
  has(id: string): boolean;
  itemOf(opId: string): ChatItem | null;
  newest(): Promise<boolean>;
  older(): Promise<boolean>;
  newer(): Promise<boolean>;
  /** Loads the page around `opId` unless it is shown; true when found. */
  around(opId: string): Promise<boolean>;
  apply(event: ChatListsEvents['chat/changed']): Promise<boolean>;
  /** Resolves after the loads started before it. */
  settled(): Promise<boolean>;
  close(): void;
}

/** A chat's id is its scope already; a direct gets `direct:`. */
declare function scopeOf(chat: string): string;
declare function commentsOf(feed: string, post: string): string;
declare function placeOf(scope: string): Place | null;
/** The watch page of a video file outside closed chats, otherwise `''`. */
declare function watchUrlOf(file: {
  scope: string;
  message: string;
  blob: string;
  details: string;
  mime: string;
}): string;
/** One minute before the end of the period's hour; 0 for 0. */
declare function dueOf(period: number): number;
declare function needsDelete(
  api: Pick<ChatListsUnit, 'cancel'>,
  chat: string,
  record: { id: string; status: ChatItem['status'] },
): Promise<boolean>;

export {
  Entity,
  Place,
  WindowRecord,
  ChatWindowOptions,
  ChatWindow,
  scopeOf,
  commentsOf,
  placeOf,
  dueOf,
  needsDelete,
  watchUrlOf,
  PAGE,
};
