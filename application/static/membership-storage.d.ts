import type { Storage } from 'globalstorage';
import type { MembershipBackend, Lock } from './membership-store.js';
export type MembershipSource = (userId: string) => {
  backend: MembershipBackend;
  lock: Lock;
};
export function createMembershipSource(options: {
  storage: Storage;
  locks?: LockManager;
}): MembershipSource;
