import type { AccountBackend } from './account-store.js';

type AccountSource = (userId: string) => {
  backend: AccountBackend;
  /** Runs the task under the lock `xxii:account:<userId>`. */
  lock<T>(task: () => Promise<T>): Promise<T>;
};

declare function createAccountSource(options: {
  storage: import('globalstorage').Storage;
  locks?: LockManager;
}): AccountSource;

export { AccountSource, createAccountSource };
