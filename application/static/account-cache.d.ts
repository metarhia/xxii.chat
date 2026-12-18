import type { AccountState } from './account-list.js';

interface AccountEvent {
  seq: number;
  period: number;
  text: string;
}

interface AccountPage {
  /** The node's record: `head` is the event id of its last event. */
  record: { seq: number; head: string };
  events: AccountEvent[];
}

interface KeptAccount {
  state: AccountState;
  /** The period of the last event read. */
  period: number;
  /** `account/fork` or `account/back` once the node showed another list. */
  damaged: string;
}

interface AccountCacheOptions {
  /** `scope`: a list both accounts are members of, for the node's access. */
  read(userId: string, after: number, scope?: string): Promise<AccountPage>;
  /** Kept accounts from the device storage, in one batch. */
  load(userIds: string[]): Promise<Map<string, KeptAccount>>;
  /** Only the accounts that changed. */
  save(accounts: Map<string, KeptAccount>): Promise<void>;
  onDamage(report: { userId: string; code: string }): void;
  /** The own account is followed by its store; `check` refuses it. */
  ownUserId?: string;
}

interface FollowOptions {
  /** Own events the node has not ordered yet: read from 0, same texts. */
  founding?: { text: string; period: number }[] | null;
  /** Each applied event; a throw stops the read without a damage. */
  onEvent?(event: AccountEvent): Promise<void>;
}

interface AccountCache {
  /**
   * Reads an unknown or hinted account, from its start once, later from
   * its kept head (X1). Refuses an account whose list the node changed or
   * shortened.
   */
  check(userIds: string[], scope?: string): Promise<Map<string, AccountState>>;
  /** The next `check` reads the account when `head` is not the kept one. */
  hint(userId: string, head: string): void;
  /** `null` while unknown or damaged. */
  stateOf(userId: string): AccountState | null;
  damageOf(userId: string): string;
}

declare function follow(
  read: (userId: string, after: number) => Promise<AccountPage>,
  userId: string,
  kept: KeptAccount | null,
  options?: FollowOptions,
): Promise<KeptAccount>;
declare function createAccountCache(options: AccountCacheOptions): AccountCache;

export {
  AccountEvent,
  AccountPage,
  KeptAccount,
  AccountCacheOptions,
  AccountCache,
  FollowOptions,
  follow,
  createAccountCache,
};
