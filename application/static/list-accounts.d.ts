import type { Storage } from 'globalstorage';
import type { AccountState } from './account-list.js';
import type { AccountPage } from './account-cache.js';
import type { AccountStore } from './account-store.js';
import type { RuntimeKeys } from './identity-storage.js';
import type { KeyPair } from './suite.js';

/** The node's `account` unit as this module calls it. */
interface AccountReadUnit {
  read(args: {
    userId: string;
    after: number;
    limit: number;
    scope?: string;
  }): Promise<AccountPage & { head?: unknown }>;
}

interface ListAccountsOptions {
  storage: Storage;
  /** The signed-in account of this device, or null. */
  account(): Promise<{ userId: string; deviceId: string } | null>;
  useAccount<T>(task: (store: AccountStore) => Promise<T> | T): Promise<T>;
  useKeys<T>(task: (keys: RuntimeKeys) => Promise<T>): Promise<T>;
  /** The node connection, loaded with the unit `account`. */
  client(): {
    active: boolean;
    load(name: string): Promise<unknown>;
    api: Record<string, unknown>;
  } | null;
  /** `accounts/damaged { userId, code }` to the tabs. */
  broadcast?(name: string, data: unknown): void;
  report?(error: unknown): void;
}

/** What `createChatLists` takes as `accounts`. */
interface ListAccountsCache {
  check(userIds: string[], scope?: string): Promise<Map<string, AccountState>>;
  hint(userId: string, head: string): void;
  stateOf(userId: string): AccountState | null;
  damageOf(userId: string): string;
}

interface ListAccounts {
  /** One account cache for the signed-in account, made again on a switch. */
  accounts: ListAccountsCache;
  /**
   * The own account key pair of a number. The seeds are opened again when
   * the account, the device or the number of own events changes.
   */
  pairOf(number: number): Promise<KeyPair>;
  /**
   * A copy of the 32-byte seed of own key `number` from the same opened
   * seeds; fails `account-key/number` or `account-key/absent`.
   */
  seedOf(number: number): Promise<Uint8Array>;
  /**
   * The worker unit `accounts.state` for the mesh: the own state from the
   * store, another account kept or read from the node, read again when
   * the given `seq` is newer than the kept one.
   */
  state(args: {
    userId: string;
    head: string;
    seq: number;
    scope?: string;
  }): Promise<AccountState>;
  /**
   * A present device of an account as file rights need it, from the own
   * store or the kept or readable state; null for an unknown or removed
   * device or an account that can not be read.
   */
  peerDevice(
    userId: string,
    deviceId: string,
  ): Promise<{ userId: string; kind: 'full' | 'storage' } | null>;
  /** Lock: drops the opened seeds and pairs. */
  close(): void;
}

declare function createListAccounts(options: ListAccountsOptions): ListAccounts;

export {
  AccountReadUnit,
  ListAccounts,
  ListAccountsCache,
  ListAccountsOptions,
  createListAccounts,
};
