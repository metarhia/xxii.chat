import type { OperationHeader } from './protected-operation.js';

type Status = 'held' | 'discarded' | 'reapplied';
type Source = 'sync' | 'peer' | 'reconstruction' | 'relay';

interface Limits {
  maxEntries: number;
  maxPerDevice: number;
  maxBytes: number;
  maxClosed: number;
}

interface Provenance {
  readonly scope: string;
  readonly userId: string;
  readonly deviceId: string;
  readonly opId: string;
  readonly ctr: number;
  readonly membershipHead: string;
  readonly keyEpoch: number;
  readonly keyId: string;
  readonly source: Source;
  readonly code: string;
  readonly reason: string | null;
  readonly seq: number;
}

interface Meta {
  id: string;
  digest: string;
  size: number;
  status: Status;
  provenance: Provenance;
  reapply: { opId: string; stage: 'prepared' | 'done' } | null;
}

interface Item {
  text: string;
  code: string;
  reason?: string | null;
  source?: Source;
}

interface Reapply {
  opId: string;
  digest: string;
  text: string;
  stage?: 'prepared' | 'done';
}

type AddStatus =
  | 'added'
  | 'duplicate'
  | 'conflict'
  | 'full'
  | 'discarded'
  | 'reapplied'
  | 'invalid';

interface Snapshot {
  v: number;
  seq: number;
  conflicts: number;
  closed: string[];
  entries: Array<{
    id: string;
    digest: string;
    size: number;
    text: string | null;
    status: Status;
    provenance: Record<string, unknown>;
    reapply: Reapply | null;
  }>;
}

interface Quarantine {
  add(item: Item & { header: OperationHeader; digest: string }): {
    status: AddStatus;
    id: string;
  };
  addText(item: Item): Promise<{ status: AddStatus; id: string | null }>;
  get(id: string): Meta | null;
  list(filter?: { status?: Status; deviceId?: string; scope?: string }): Meta[];
  take(id: string): string;
  discard(id: string): Meta;
  release(id: string): { text: string; digest: string };
  prepare(id: string, reapply: Reapply): Reapply;
  complete(id: string): Meta;
  reapplyOf(id: string): Reapply | null;
  counts(): {
    held: number;
    discarded: number;
    reapplied: number;
    bytes: number;
    conflicts: number;
  };
  has(id: string): boolean;
  export(): Snapshot;
}

declare const DEFAULTS: Limits;
declare const SOURCES: Source[];

declare function idOf(header: { deviceId: string; opId: string }): string;
declare function candidatesOf(
  snapshot: {
    entries: Array<{
      status: string;
      text: string | null;
      code: string | null;
    }>;
  },
  source?: Source,
): Item[];
declare function createQuarantine(options?: {
  limits?: Partial<Limits>;
  snapshot?: Snapshot;
}): Quarantine;

export {
  Status,
  Source,
  Limits,
  Provenance,
  Meta,
  Item,
  Reapply,
  Snapshot,
  Quarantine,
  DEFAULTS,
  SOURCES,
  idOf,
  candidatesOf,
  createQuarantine,
};
