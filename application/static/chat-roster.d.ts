import type { Storage } from 'globalstorage';
import type { ChatWriters, MemberRole } from './chat-entry.js';
import type { ParsedEntry } from './chat-entry.js';
import type { ChatChangesOptions } from './chat-changes.js';
import type { ChatListsUnit, ChatSession } from './chat-lists.js';
import type { ChatSummary, WireEntry } from './chat-lists.js';
import type { LocalHead } from './chat-heads.js';
import type { PeerLists } from './chat-peers.js';
import type { FileService } from './file-service.js';

/** A group as this device verified it from its `members` entries. */
interface GroupRecord {
  /** Position of the newest applied `members` entry. */
  roster: number;
  owners: number;
  /** Accounts in the roster. */
  members: number;
  /** Position of the newest `members` entry the device heard of. */
  newest: number;
  /** A refusal of `membersRule` or `entry/founding`; `''` otherwise. */
  problem: string;
  /** Spans in which each owner or admin led, by account id; `to` 0 open. */
  leaders: Record<string, { from: number; to: number }[]>;
  /** From the verified founding entry; `''` before it is applied. */
  writers: ChatWriters | '';
}

/** An account in the verified roster of a group. */
interface MemberRecord {
  userId: string;
  account: string;
  chat: string;
  role: MemberRole | null;
  /** Position of the `members` entry that set the role. */
  at: number;
  /** Position of the `members` entry that added the account. */
  since: number;
  /** Author of that entry. */
  by: string;
}

interface ChatRosterOptions {
  storage: Storage;
  products: unknown;
  lockOf: ChatChangesOptions['lockOf'];
  once<T>(
    current: ChatSession,
    key: string,
    task: () => Promise<T>,
  ): Promise<T>;
  session(): ChatSession;
  changed(chat?: string): void;
  call(current: ChatSession, method: string, args: object): Promise<any>;
  isOnline(): boolean;
  quietly<T>(task: Promise<T>): Promise<T | false>;
  readHead(current: ChatSession, chat: string): Promise<LocalHead>;
  changeHead(
    current: ChatSession,
    chat: string,
    change: (head: LocalHead) => LocalHead,
  ): Promise<LocalHead>;
  storedAt(chat: string, seq: number): Promise<WireEntry | null>;
  dropRecord: ChatChangesOptions['dropRecord'];
  dropScope: ChatChangesOptions['dropScope'];
  /** Raised by `forget`: a walk that began before it writes nothing. */
  epochOf(current: ChatSession, chat: string): number;
  checkEntry: ChatChangesOptions['checkEntry'];
  /** Opens a sealed body; `null` while its key is missing. */
  openBody(
    current: ChatSession,
    chat: string,
    parsed: ParsedEntry,
    missing: Set<string>,
  ): Promise<unknown>;
  /** The entry at `seq`, fetched when absent and verified; else `null`. */
  verifiedAt(
    current: ChatSession,
    chat: string,
    seq: number,
  ): Promise<ParsedEntry | null>;
  /** A node method that returns entries; they are stored and verified. */
  fetchFound(
    current: ChatSession,
    chat: string,
    method: 'find' | 'roster' | 'keys',
    args: object,
  ): Promise<{ entries: WireEntry[] }>;
  /** `chat/changed` and `chat/summary` to the tabs. */
  tell(current: ChatSession, chat: string): void;
  /** A kept picture of a repaired `about` is held again. */
  files: Pick<FileService, 'copy' | 'claim' | 'release'>;
  /**
   * After each stored `members` entry is applied, in the order of the
   * roster, also when it ends in a `problem`.
   */
  notedMembers?(chat: string, seq: number): void;
}

interface ChatRoster {
  readGroup(chat: string): Promise<GroupRecord>;
  /**
   * Whether the account led the group, as owner or admin, at the position:
   * null while the verified roster does not reach it.
   */
  leadsAt(chat: string, userId: string, seq: number): Promise<boolean | null>;
  readMember(chat: string, userId: string): Promise<MemberRecord | null>;
  memberPage(
    chat: string,
    after: string,
    limit: number,
  ): Promise<{ items: MemberRecord[]; next: string | null }>;
  /** Position at which the account joined a closed group, else 0. */
  joinedAt(current: ChatSession, chat: string): Promise<number>;
  /** Applies the `members` entries among these and notes newer ones. */
  learnGroup(
    current: ChatSession,
    chat: string,
    entries: WireEntry[],
  ): Promise<void>;
  /** Notes the position of a newer `members` entry and catches up. */
  noteRoster(current: ChatSession, chat: string, newest: number): Promise<void>;
  /** Walks the `members` entries back from the newest one and applies them. */
  catchUpRoster(current: ChatSession, chat: string): Promise<void>;
  /**
   * Writes the group's `about` again with the current key, later; a kept
   * picture goes as a file of the new entry.
   */
  repairLater(current: ChatSession, chat: string): void;
  /** Of a request only the adder's `about` names the group. */
  groupSummary(
    current: ChatSession,
    head: LocalHead,
    isRequest?: boolean,
  ): Promise<
    Pick<
      ChatSummary,
      'role' | 'about' | 'by' | 'since' | 'addedAt' | 'members' | 'writers'
    >
  >;
  /** The adder from the `members` entry at `since`; `''` when unknown. */
  learnBy(current: ChatSession, head: LocalHead): Promise<string>;
  listMembers: ChatListsUnit['members'];
  peerMember: PeerLists['member'];
  /** Drops the roster of the chat and its caches in the session. */
  forget(current: ChatSession, chat: string): Promise<void>;
}

declare const MEMBER_PAGE: number;

declare function isClosedGroup(chat: string): boolean;

/** Every `chat:` scope; open chats keep only their owners and admins. */
declare function hasRoster(chat: string): boolean;

/**
 * The roster of each group as this device verified it from the `members`
 * entries, the spans of its leaders and the group's `about`.
 */
declare function createChatRoster(options: ChatRosterOptions): ChatRoster;

export {
  GroupRecord,
  MemberRecord,
  ChatRosterOptions,
  ChatRoster,
  MEMBER_PAGE,
  isClosedGroup,
  hasRoster,
  createChatRoster,
};
