import type { Storage } from 'globalstorage';
import type { ChatItem } from './chat-lists.js';

interface OrderedRow {
  seq: number;
  opId: string;
  oldest: string;
  newest: string;
}

interface OrderedRange {
  before?: string;
  after?: string;
  around?: string;
  limit: number;
}

interface ProfileChoice {
  seq: number;
  opId: string;
  seen: number;
}

interface ChatOrder {
  scopeOf(chat: string): string;
  drop(chat: string, opId: string): Promise<void>;
  change(
    chat: string,
    item: Pick<ChatItem, 'type' | 'target' | 'seq'>,
  ): Promise<unknown> | null;
  eraseChanges(
    chat: string,
    target: string,
    erase: (seq: number) => Promise<void>,
  ): Promise<boolean>;
  put(
    chat: string,
    item: ChatItem,
    mentions?: boolean,
    replies?: boolean | null,
  ): Promise<unknown>;
  resolveReplies(chat: string, parent: string): Promise<boolean>;
  unread(
    chat: string,
    seq: number,
  ): Promise<{ mentions: number; replies: number }>;
  profile(
    chat: string,
    userId: string,
    choice?: ProfileChoice,
  ): Promise<ProfileChoice | undefined>;
  get(chat: string, opId: string): Promise<OrderedRow | null>;
  page(
    chat: string,
    args: OrderedRange,
    pending?: ChatItem[],
  ): Promise<{
    rows: OrderedRow[];
    more: { before: boolean; after: boolean };
  }>;
}

declare function createChatOrder(storage: Storage, replica: string): ChatOrder;

export { ChatOrder, OrderedRange, OrderedRow, createChatOrder };
