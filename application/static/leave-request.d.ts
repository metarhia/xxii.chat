import type { MembershipStore } from './membership-store.js';

declare const VERSION: number;
declare const PURPOSE: string;

declare function createLeave(options: {
  userId: string;
  deviceId: string;
  head: string;
  signPrivate: CryptoKey;
  time?: number;
}): Promise<string>;
declare function readLeave(options: {
  text: string;
  store: MembershipStore;
}): Promise<{ deviceId: string; userId: string; time: number }>;

export { VERSION, PURPOSE, createLeave, readLeave };
