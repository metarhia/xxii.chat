import type { IdentityService } from './identity.js';
import type { MembershipStore } from './membership-store.js';
import type { Trust } from './authorship.js';

interface AuthorshipApi {
  sign(args: {
    entity: string;
    id: string;
    fields: Record<string, string | number>;
  }): Promise<{ proof: string }>;
  verify(args: {
    proof: string;
    entity: string;
    id: string;
    record: Record<string, unknown>;
  }): Promise<{ trust: Trust; userId?: string; deviceId?: string }>;
}

interface AuthorshipService {
  api: AuthorshipApi;
}

declare function createAuthorshipService(options: {
  identity: Pick<IdentityService, 'use' | 'useMembership'>;
  peers?: (userId: string) => Promise<MembershipStore | null>;
}): AuthorshipService;

export { AuthorshipApi, AuthorshipService, createAuthorshipService };
