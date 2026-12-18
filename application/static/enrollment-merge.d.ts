import type { IdentityService } from './identity.js';
import type { PersonalSync } from './personal-sync.js';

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
    kind: 'full' | 'storage';
    addresses?: MergeAddresses;
  }): Promise<void>;
  verify(binding: MergeBinding): Promise<void>;
  resume(): Promise<MergeStatus>;
  sweep(kept: Set<string>): Promise<void>;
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
      options: { scope: string; sync: false; revision: string | null },
    ): Promise<unknown>;
  };
  identity: IdentityService;
  personal: Pick<PersonalSync, 'fillMissing' | 'state'>;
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
