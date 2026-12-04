import type { IdentityService } from './identity.js';
import type { PersonalService } from './personal-service.js';

interface MergeCounts {
  app: number;
  call: number;
  contacts: number;
  drafts: number;
  notes: number;
  follows: number;
}

interface MergeAddresses {
  owner: string;
  items: Array<{ peer: string; name: string }>;
}

type MergeSettings = Record<
  'app-settings' | 'call-settings',
  Record<string, string | number | boolean>
>;

interface MergeReview {
  from: string;
  deviceId: string;
  head: string;
  settings: MergeSettings;
  items: Array<{
    entity: 'contacts' | 'drafts' | 'saved-messages' | 'followed-threads';
    key: string;
    fields: Record<string, unknown>;
  }>;
  counts: MergeCounts;
}

interface MergeBinding {
  id: string;
  from: string;
  to: string;
  deviceId: string;
}

type MergeStatus =
  | { state: 'none' }
  | { state: 'pending' | 'complete'; counts: MergeCounts; code: string };

interface EnrollmentMerge {
  inspect(addresses?: MergeAddresses): Promise<MergeReview>;
  stage(args: {
    id: string;
    to: string;
    review: MergeReview;
    perms: string[];
    addresses?: MergeAddresses;
  }): Promise<void>;
  verify(binding: MergeBinding): Promise<void>;
  resume(): Promise<MergeStatus>;
  state(): Promise<MergeStatus>;
}

declare function createEnrollmentMerge(options: {
  replica: {
    read(id: string): Promise<{
      data: Record<string, unknown> | null;
      entity: string;
      scope: string;
      revision: string;
      deleted?: boolean;
    } | null>;
    assign(
      entity: string,
      id: string,
      fields: Record<string, unknown>,
      options: { scope: string; sync: false; expectedRevision: string | null },
    ): Promise<unknown>;
  };
  identity: IdentityService;
  readSource(userId: string): Promise<{
    get(id: string): Promise<Record<string, unknown> | null>;
    query(
      entity: string,
      after: string | undefined,
      limit: number,
    ): Promise<{
      items: Array<{ id: string; value: unknown }>;
      next: string | null;
    }>;
  }>;
  personal: Pick<PersonalService, 'fillMissing' | 'state'>;
}): EnrollmentMerge;

export {
  EnrollmentMerge,
  MergeBinding,
  MergeAddresses,
  MergeCounts,
  MergeReview,
  MergeStatus,
  createEnrollmentMerge,
};
