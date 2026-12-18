import type { AccountState } from './account-list.js';

declare function createLeave(options: {
  userId: string;
  deviceId: string;
  head: string;
  signPrivate: CryptoKey;
  time?: number;
}): Promise<string>;
declare function readLeave(options: {
  text: string;
  state: AccountState;
}): Promise<{ deviceId: string; userId: string; time: number }>;

export { createLeave, readLeave };
