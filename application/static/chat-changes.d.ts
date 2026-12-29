import type { Storage } from 'globalstorage';
import type { EntryReader, ParsedEntry } from './chat-entry.js';
import type { ChatSession, ChatState, WireEntry } from './chat-lists.js';

type Lock = <T>(task: () => Promise<T>) => Promise<T>;

interface ChatChangesOptions {
  storage: Storage;
  products: unknown;
  openBody: import('./chat-verify.js').ChatVerify['openBody'];
  report(error: unknown): void;
  lockOf(locks: Map<string, Lock>, key: string): Lock;
  copyOf(chat: string): unknown;
  dropRecord(entity: string, scope: string, id: string): Promise<boolean>;
  dropScope(entity: string, scope: string): Promise<void>;
  parsedOf: EntryReader;
  /** Verifies an entry: `null` when it is not shown. */
  checkEntry(
    current: ChatSession,
    chat: string,
    entry: WireEntry,
  ): Promise<ParsedEntry | null>;
  /**
   * Whether the roster of an ordinary group gives the account the role of
   * owner or admin at the position; null where the roster cannot tell.
   */
  leadsAt(chat: string, userId: string, seq: number): Promise<boolean | null>;
}

interface ChatChanges {
  readState(chat: string, target: string): Promise<ChatState | null>;
  writeState(chat: string, state: ChatState): Promise<unknown>;
  stateLock(current: ChatSession, chat: string): Lock;
  /**
   * Applies the changes among these entries by `changeAllowed`; held
   * ones wait in the state. Returns the targets that changed.
   */
  learnChanges(
    current: ChatSession,
    chat: string,
    entries: WireEntry[],
  ): Promise<string[]>;
  /** OpIds of outbox items that their targets' states no longer allow. */
  refusedOf(chat: string, items: { opId: string }[]): Promise<Set<string>>;
  keepAllowed<T extends { opId: string }>(
    chat: string,
    items: T[],
  ): Promise<T[]>;
  pinnedStates(
    chat: string,
    after: number,
    limit: number,
  ): Promise<{ states: ChatState[]; next: number }>;
  /** Erases the deleted content that is due, a bounded number of rounds. */
  sweepDue(current: ChatSession): Promise<void>;
  /** Drops the states and due erasures of the chat. */
  forget(chat: string): Promise<void>;
}

/** Interval of `sweepDue`, ms. */
declare const SWEEP_MS: number;

/**
 * The state of each target of changes (edits, reactions, deletions,
 * pins), the changes held until they can be decided and the erasure of
 * deleted content when it is due.
 */
declare function createChatChanges(options: ChatChangesOptions): ChatChanges;

export { ChatChangesOptions, ChatChanges, SWEEP_MS, createChatChanges };
