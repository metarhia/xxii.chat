import type { FileItem, MemberRole } from './chat-entry.js';
import type { ChatItem, ChatListsUnit, ChatSession } from './chat-lists.js';
import type { HeadItem, ReadPosition, WireEntry } from './chat-lists.js';
import type { ChatRoster } from './chat-roster.js';
import type { ChatRequests, RequestState } from './chat-requests.js';

/** What this device keeps of a chat: `local:chat-head:<userId>`. */
interface LocalHead {
  chat: string;
  /** The node's head as the device trusts it. */
  seq: number;
  hash: string;
  period: number;
  shown: number;
  /** Newest position in the copy. */
  stored: number;
  read: ReadPosition;
  /** A read mark not yet sent to the node; 0 when none. */
  marked: number;
  peer: number | null;
  last: number;
  /** Positions after the read one, ascending. */
  mentions: number[];
  replies: number[];
  problem: '' | 'rewritten';
  role: MemberRole | null;
  since: number;
  roster: number;
  about: { op: string; seq: number } | null;
  by: string;
  waiting?: boolean;
  removed: boolean;
}

/** Entries counted into the head: mentions, replies, the last shown. */
interface Counted {
  repeat?: boolean;
  mentions: number[];
  replies: number[];
  last: number;
  /** Files of the counted entries that the device wants. */
  files: FileItem[];
  read: number;
}

interface ChatHeadsOptions {
  broadcast(event: string, data: unknown): void;
  report(error: unknown): void;
  session(): ChatSession;
  call(current: ChatSession, method: string, args: object): Promise<any>;
  quietly<T>(task: Promise<T>): Promise<T | false>;
  readHead(current: ChatSession, chat: string): Promise<LocalHead>;
  changeHead(
    current: ChatSession,
    chat: string,
    change: (head: LocalHead) => LocalHead,
  ): Promise<LocalHead>;
  eachHead(current: ChatSession): AsyncGenerator<LocalHead>;
  entryAt(
    current: ChatSession,
    chat: string,
    seq: number,
  ): Promise<WireEntry | null>;
  readWindow(
    chat: string,
    range: { after?: number; before?: number; limit: number },
  ): Promise<{ entries: WireEntry[] }>;
  isClosedGroup(chat: string): boolean;
  groupSummary: ChatRoster['groupSummary'];
  /** R1: requests are only summed up, and beyond the limit not at all. */
  stateOf?: ChatRequests['stateOf'];
  noteRoster: ChatRoster['noteRoster'];
  repairLater: ChatRoster['repairLater'];
  /** Own items of the outbox not yet confirmed, opened. */
  pendingOf(current: ChatSession, chat: string): Promise<ChatItem[]>;
  pendingChanges(
    current: ChatSession,
    chat: string,
    pending: ChatItem[],
  ): Promise<ChatItem[]>;
  verifyItems(
    current: ChatSession,
    chat: string,
    entries: WireEntry[],
  ): Promise<ChatItem[]>;
}

interface ChatHeads {
  /** `chat/changed` to the tabs: positions and targets that changed. */
  tell(
    current: ChatSession,
    chat: string,
    seqs?: number[],
    targets?: string[],
  ): void;
  summary: ChatListsUnit['summary'];
  mark: ChatListsUnit['mark'];
  /** Listener of the node's `mark`: a read position of another device. */
  onMark(current: ChatSession): (data: unknown) => void;
  /** A change of the local head by a head item of the node. */
  nodeHead(
    item: Pick<HeadItem, 'chat' | 'head'> & Partial<HeadItem>,
  ): (known: LocalHead) => LocalHead;
  learnHead(
    current: ChatSession,
    item: Pick<HeadItem, 'chat' | 'head'> & Partial<HeadItem>,
  ): Promise<{
    head: LocalHead;
    isMoved: boolean;
    isChanged: boolean;
    state: RequestState;
  }>;
  /** Heads of comment lists that came with a page of their posts. */
  learnComments(current: ChatSession, heads: unknown[]): Promise<void>;
}

declare function emptyHead(chat: string): LocalHead;

declare function headView(head: LocalHead): {
  seq: number;
  shown: number;
  read: number;
};

/** The node's head as the device trusts it. */
interface TrustedHead {
  seq: number;
  hash: string;
  period: number;
}

declare function trustedOf(head: TrustedHead): TrustedHead;

/**
 * What a device shows of its chats: summaries, read marks, mentions and
 * replies, and the heads the node tells.
 */
declare function createChatHeads(options: ChatHeadsOptions): ChatHeads;

export {
  LocalHead,
  TrustedHead,
  Counted,
  ChatHeadsOptions,
  ChatHeads,
  emptyHead,
  headView,
  trustedOf,
  createChatHeads,
};
