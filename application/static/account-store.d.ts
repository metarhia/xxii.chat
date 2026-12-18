import type { AccountState } from './account-list.js';
import type { AccountPage, AccountEvent } from './account-cache.js';

interface KeptEvent {
  text: string;
  period: number;
  /** The period came from the node; it never changes again. */
  ordered: boolean;
}

interface AccountBackend {
  load(): Promise<KeptEvent[]>;
  put(seq: number, event: KeptEvent): Promise<void>;
}

interface AccountStore {
  userId: string;
  state(): AccountState | null;
  texts(): string[];
  periods(): number[];
  /** The texts sent with a sign-in; `account/founding` above 64. */
  founding(): string[];
  /** The genesis of this account; `account/exists`, `account/user`. */
  found(text: string): Promise<AccountState>;
  /** Pages from the node through `follow`; their periods become kept. */
  pull(read: (after: number) => Promise<AccountPage>): Promise<AccountState>;
  /** Events from another device; their periods wait for the node. */
  learn(page: AccountEvent[]): Promise<AccountState>;
}

declare function openAccountStore(options: {
  backend: AccountBackend;
  userId: string;
}): Promise<AccountStore>;

export { KeptEvent, AccountBackend, AccountStore };
export { openAccountStore };
