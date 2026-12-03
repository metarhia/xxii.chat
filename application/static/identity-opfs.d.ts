import type { IdentityStore, IdentityEnv } from './identity-storage.js';

declare function createOpfsStore(
  storage?: StorageManager,
  base?: string,
): IdentityStore;
declare function createBrowserEnv(): IdentityEnv;

export { createOpfsStore, createBrowserEnv };
