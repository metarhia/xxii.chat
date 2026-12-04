import type { IdentityService } from './identity.js';

declare const MAX_SIZE: number;
declare function exportMembership(identity: IdentityService): Promise<string>;
declare function recoverAccount(
  identity: IdentityService,
  args: { bundle: string; credential: string; expected: string },
): Promise<{ userId: string; from: string }>;

export { MAX_SIZE, exportMembership, recoverAccount };
