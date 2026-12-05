import type { LogSnapshot } from './protected-log.js';
import type { MembershipState } from './membership.js';
import type { OpenOptions, OpenResult } from './protected-operation.js';
import type { OperationHeader } from './protected-operation.js';

type Kind = 'valid' | 'historical' | 'quarantine' | 'reject' | 'defer';

interface Classified {
  kind: Kind;
  code: string | null;
  reason: string | null;
  key: string | null;
  digest?: string;
  deviceId?: string;
  header?: OperationHeader;
  recoverable: boolean;
  authentic: boolean;
  opened?: Extract<OpenResult, { ok: true }>;
}

type Entry = LogSnapshot['entries'][number];

interface Verdict {
  uncertain: string[];
  blocked: string[];
  certain: string[];
}

interface RebuildPlan {
  order: string[];
  dropped: string[];
  digests: Map<string, string>;
  needed: boolean;
}

interface Moved {
  key: string;
  status: Entry['status'];
  code: string | null;
}

type Certify = (
  header: Pick<OperationHeader, 'scope' | 'userId' | 'deviceId' | 'opId'>,
  digest: string,
) => boolean | Promise<boolean>;

interface RebuildResult {
  applied: string[];
  missing: string[];
  mismatched: string[];
  failed: Array<{ key: string; code: string }>;
  complete: boolean;
}

declare const KINDS: Kind[];

declare function keyOf(entry: { deviceId: string; opId: string }): string;
declare function classifyOperation(
  options: OpenOptions & { probe?: boolean },
): Promise<Classified>;
declare function orderEntries(
  entries: Array<{ key: string; opId: string; deps: string[] }>,
): string[];
declare function dependentsOf(
  entries: Array<{ key: string; opId: string; deps: string[] }>,
  seeds: string[],
): string[];
declare function reviewLog(options: {
  snapshot: LogSnapshot;
  state?: MembershipState;
  memberships?: Map<string, MembershipState>;
  scope: string;
  userId: string;
  texts?: Map<string, string>;
  certified?: Certify;
}): Promise<Verdict>;
declare function reclassifyLog(
  snapshot: LogSnapshot,
  verdict: Verdict,
  texts?: Map<string, string>,
): { snapshot: LogSnapshot; moved: Moved[] };
declare function releaseLog(options: {
  snapshot: LogSnapshot;
  scope: string;
  userId: string;
  certified?: Certify;
  texts?: Map<string, string>;
  direct?: boolean;
}): Promise<{ snapshot: LogSnapshot; released: string[] }>;
declare function planRebuild(
  snapshot: LogSnapshot,
  verdict: Verdict,
): RebuildPlan;
declare function rebuild(options: {
  plan: RebuildPlan;
  source: (key: string) => Promise<string | null> | string | null;
  context: Omit<OpenOptions, 'text'>;
  apply: (
    opened: Extract<OpenResult, { ok: true }>,
    text: string,
  ) => Promise<void> | void;
}): Promise<RebuildResult>;
declare function reconcile(options: {
  snapshot: LogSnapshot;
  state?: MembershipState;
  memberships?: Map<string, MembershipState>;
  scope: string;
  userId: string;
  certified?: Certify;
  texts?: Map<string, string>;
}): Promise<{
  verdict: Verdict;
  plan: RebuildPlan;
  snapshot: LogSnapshot;
  moved: Moved[];
}>;

export {
  Kind,
  Classified,
  Verdict,
  RebuildPlan,
  RebuildResult,
  Certify,
  Moved,
  KINDS,
  keyOf,
  classifyOperation,
  orderEntries,
  dependentsOf,
  reviewLog,
  reclassifyLog,
  releaseLog,
  planRebuild,
  rebuild,
  reconcile,
};
