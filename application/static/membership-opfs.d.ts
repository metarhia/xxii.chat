import type { MembershipBackend, Lock } from './membership-store.js';
import type { IdentityStore } from './identity-storage.js';

interface MembershipHandle {
  backend: MembershipBackend;
  lock: Lock;
}

type MembershipSource = (userId: string) => MembershipHandle;

declare const MEMBERSHIP_DIRECTORY: string;
declare const MEMBERSHIP_LOCK: string;

declare function createFileBackend(
  files: IdentityStore,
  userId: string,
): MembershipBackend;
declare function createFileLock(
  locks: {
    request<T>(
      name: string,
      options: { mode: 'exclusive' },
      run: () => Promise<T>,
    ): Promise<T>;
  },
  userId: string,
): Lock;
declare function createMembershipSource(options?: {
  storage?: StorageManager;
  locks?: LockManager;
}): MembershipSource;

export {
  MembershipHandle,
  MembershipSource,
  MEMBERSHIP_DIRECTORY,
  MEMBERSHIP_LOCK,
  createFileBackend,
  createFileLock,
  createMembershipSource,
};
