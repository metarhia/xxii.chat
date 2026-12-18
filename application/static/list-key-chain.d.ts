import type { AccountState } from './account-list.js';
import type { KeysBody } from './list-keys.js';
import type { KeyPair } from './suite.js';

interface KeysEntry {
  header: { userId: string };
  body: KeysBody;
}

interface MembersChange {
  add?: { userId: string }[];
  remove?: string[];
}

interface RosterPosition {
  /** The seq of the last `members` entry applied. */
  roster: number;
  /** The newest `members` seq known. */
  newest: number;
  problem: string;
}

interface KeyHints {
  key: { commit: string; seq: number; author: string; stale: boolean } | null;
  members: [userId: string, number: number, public: string, head: string][];
}

interface KeyChainOptions {
  storage: object;
  userId: string;
  accounts: {
    check(
      userIds: string[],
      scope?: string,
    ): Promise<Map<string, AccountState>>;
    hint(userId: string, head: string): void;
  };
  ownState(): Promise<AccountState>;
  pairOf(number: number): Promise<KeyPair>;
  roster: {
    members(chat: string): Promise<string[]>;
    position(chat: string): Promise<RosterPosition>;
  };
  /**
   * `chats/keys`, or `null` without the node. Asked at the first sealing
   * of a chat, after `refused`, after `moved` of a member and once a day.
   */
  hintsOf?(chat: string): Promise<KeyHints | null>;
  /** Learns the newest stored `keys` entry from the node. */
  newestOf?(
    chat: string,
    key: { commit: string; seq: number } | null,
  ): Promise<unknown>;
  /** The own envelope of the newest key did not open to it (K3). */
  renew?(chat: string): unknown;
  /**
   * `''`, or the code `sealing` fails with: while the chat is held no key
   * is made or given and nothing is sealed. `''` by default.
   */
  heldOf?(chat: string): Promise<string>;
  now?(): number;
  dropScope(entity: string, scope: string): Promise<void>;
  report(error: unknown): void;
}

interface SealingKey {
  commit: string;
  material: Uint8Array;
  /** A new key to send before the entries sealed with it. */
  keys: KeysBody | null;
}

interface KeyChain {
  /** A stored `keys` entry: its position, K1, the own envelope, K3. */
  learnKeys(chat: string, parsed: KeysEntry, seq: number): Promise<boolean>;
  learnMembers(chat: string, seq: number, author?: string): Promise<unknown>;
  /** A `keys` entry given with a waiting entry (W1). */
  given(chat: string, parsed: KeysEntry): Promise<boolean>;
  /** Direct entries name any preceding valid key, groups the last one. */
  named(
    chat: string,
    commit: string,
    seq: number,
  ): Promise<{ isKnown: boolean; material: Uint8Array | null }>;
  material(chat: string, commit: string): Promise<Uint8Array | null>;
  /** Positions of the `keys` entries with these commits, or the newest. */
  seqsOf(chat: string, commits: string[]): Promise<number[]>;
  /** A held chat fails; else X1, then the newest fresh key or a new one. */
  sealing(chat: string, change?: MembersChange | null): Promise<SealingKey>;
  refused(chat: string, commit: string): void;
  /** `account/head` of an account: its chats ask for hints again. */
  moved(memberId: string): Promise<void>;
  forget(chat: string, keepKeys?: boolean): Promise<void>;
}

declare function createKeyChain(options: KeyChainOptions): KeyChain;

export {
  KeysEntry,
  MembersChange,
  RosterPosition,
  KeyHints,
  KeyChainOptions,
  SealingKey,
  KeyChain,
  createKeyChain,
};
