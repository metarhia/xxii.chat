import type { ChatItem, ChatPage, ChatSession } from './chat-lists.js';
import type { PathEntry, WireEntry } from './chat-lists.js';
import type { ChatPagesOptions } from './chat-pages.js';
import type { ChatVerify } from './chat-verify.js';
import type { OrderedRange } from './chat-order.js';

type Options = Pick<
  ChatPagesOptions,
  'readHead' | 'verifyItems' | 'pendingOf' | 'keepAllowed'
>;

interface DirectPagesOptions extends Options {
  readPositions(chat: string, positions: Set<number>): Promise<WireEntry[]>;
  relatedOf(
    current: ChatSession,
    chat: string,
    items: ChatItem[],
  ): Promise<ChatItem[]>;
  locate(current: ChatSession, chat: string, opId: string): Promise<number>;
}

interface DirectPages {
  page(
    current: ChatSession,
    chat: string,
    args: OrderedRange,
  ): Promise<ChatPage>;
  searchable(
    current: ChatSession,
    chat: string,
    items: ChatItem[],
  ): Promise<ChatItem[]>;
}

declare function verifiedRange(
  entries: PathEntry[],
  args: { before: number; limit: number },
  check: (entry: WireEntry) => Promise<unknown>,
): Promise<number>;

declare function prepareHistory(
  current: ChatSession,
  chat: string,
  entries: PathEntry[],
  args: { before: number; limit: number } | null,
  verify: Pick<ChatVerify, 'checkEntry' | 'fetchKeys'>,
): Promise<number>;

declare function createDirectPages(options: DirectPagesOptions): DirectPages;

export {
  DirectPages,
  DirectPagesOptions,
  createDirectPages,
  prepareHistory,
  verifiedRange,
};
