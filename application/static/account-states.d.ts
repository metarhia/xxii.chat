import type { KeptAccount } from './account-cache.js';

interface AccountStorage {
  readRecord(id: string): Promise<unknown>;
  mutate(commands: object[]): Promise<unknown>;
}

interface AccountStates {
  /** A missing or unreadable account is left out and read from its start. */
  load(userIds: string[]): Promise<Map<string, KeptAccount>>;
  save(accounts: Map<string, KeptAccount>): Promise<void>;
}

/** Checked states of other accounts, one local record per account. */
declare function accountStates(storage: AccountStorage): AccountStates;

export { AccountStorage, AccountStates, accountStates };
