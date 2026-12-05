import type { OpenOptions, OperationHeader } from './protected-operation.js';
import type { OpenResult } from './protected-operation.js';

type Status = 'pending' | 'applied' | 'rejected' | 'quarantined';
type Wait = 'deps' | 'key' | 'head';

interface LogLimits {
  maxPending: number;
  maxPendingBytes: number;
  maxQuarantined: number;
  maxEntries: number;
  maxAhead: number;
  maxEvidence: number;
}

interface EntrySummary {
  key: string;
  status: Status;
  code: string | null;
  wait: Wait | null;
}

interface Outcome {
  status: Status;
  code?: string | null;
  wait?: Wait | null;
  unverified?: boolean;
}

interface Offer {
  kind: 'new' | 'retry' | 'duplicate' | 'conflict';
  key: string;
  status?: Status;
  code?: string | null;
}

interface LogSnapshot {
  v: number;
  entries: Array<{
    key: string;
    opId: string;
    deviceId: string;
    digest: string;
    status: Status;
    code: string | null;
    wait: Wait | null;
    deps: string[];
    ctr: number | null;
    text: string | null;
    ready: boolean;
  }>;
  cursors: Array<{ source: string; done: number; ahead: number[] }>;
  evidence: Array<Record<string, unknown>>;
}

interface Evidence {
  kind: 'ctr-reuse' | 'conflict';
  [name: string]: unknown;
}

interface ProtectedLog {
  offer(header: OperationHeader, digest: string): Offer;
  drop(key: string): void;
  missing(header: OperationHeader): string[];
  settle(
    header: OperationHeader,
    digest: string,
    outcome: Outcome,
    text?: string | null,
  ): EntrySummary & { evicted: string[] };
  ready(): Array<{ key: string; text: string }>;
  wake(wait: Wait): number;
  mark(source: string, position: number): number;
  advance(source: string, position: number): number;
  adopt(
    items: Array<{ deviceId: string; opId: string; digest: string }>,
  ): number;
  cursor(source: string): number;
  export(): LogSnapshot;
  get(key: string): EntrySummary | null;
  has(opId: string): boolean;
  find(opIds: Set<string>): Map<string, { deviceId: string; ctr: number }>;
  evidence(): Evidence[];
  stats(): {
    entries: number;
    applied: number;
    pending: number;
    rejected: number;
    quarantined: number;
    pendingBytes: number;
  };
}

interface IngestResult {
  key: string | null;
  status: Status;
  code: string | null;
  duplicate?: boolean;
}

type Opened = Extract<OpenResult, { ok: true }>;

interface IngestOptions {
  log: ProtectedLog;
  text: string;
  context: Omit<OpenOptions, 'text'>;
  apply: (opened: Opened, text: string) => Promise<void> | void;
  source?: string;
  position?: number;
}

declare const DEFAULTS: LogLimits;

declare function createLog(options?: {
  limits?: Partial<LogLimits>;
  snapshot?: LogSnapshot;
}): ProtectedLog;
declare function ingest(options: IngestOptions): Promise<{
  result: IngestResult;
  results: IngestResult[];
  applied: string[];
}>;

declare function drain(
  options: Omit<IngestOptions, 'text' | 'source' | 'position'>,
): Promise<{ results: IngestResult[]; applied: string[] }>;

export {
  Status,
  Wait,
  LogLimits,
  EntrySummary,
  Outcome,
  Offer,
  LogSnapshot,
  Evidence,
  ProtectedLog,
  IngestResult,
  Opened,
  IngestOptions,
  DEFAULTS,
  createLog,
  ingest,
  drain,
};
