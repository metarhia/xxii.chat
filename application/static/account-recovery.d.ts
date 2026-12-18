import type { IdentityService } from './identity.js';

interface BackupDevice {
  deviceId: string;
  name: string;
  kind: string;
  isAdmin: boolean;
}

interface RecoverArgs {
  bundle: string;
  credential: string;
  expected: string;
  keep?: string[];
}

declare const MAX_SIZE: number;
declare function exportMembership(identity: IdentityService): Promise<string>;
declare function reviewBackup(
  bundle: string,
): Promise<{ devices: BackupDevice[] }>;
declare function recoverAccount(
  identity: IdentityService,
  args: RecoverArgs,
): Promise<{ userId: string; from: string }>;

export {
  BackupDevice,
  RecoverArgs,
  MAX_SIZE,
  exportMembership,
  reviewBackup,
  recoverAccount,
};
