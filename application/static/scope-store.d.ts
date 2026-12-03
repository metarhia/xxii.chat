import type { JournalPage } from './protected-journal.js';
import type { Keyring } from './keyring.js';
import type { MembershipStore } from './membership-store.js';
import type { LogLimits, IngestResult } from './protected-log.js';
import type { Validator } from './protected-operation.js';
import type { OutboxView, OutboxState } from './outbox.js';
import type { StateFiles } from './protected-storage.js';
import type { Certify } from './revocation.js';
import type { Meta } from './quarantine.js';
import type { QuarantineStore } from './quarantine-store.js';
import type { Entry } from './checkpoint.js';

interface PersonalDelta {
  id: string;
  entity: string;
  target: string;
  data: Record<string, unknown>;
}

interface ReplicaLike {
  id: string;
  clock(): number;
  get(target: string): Promise<unknown>;
  join(
    deltas: PersonalDelta[],
  ): Promise<Array<{ entity: string; target: string }>>;
  reset(): Promise<void>;
  cachedBlock(id: string): unknown;
  query(
    entity: string,
    after: string | undefined,
    limit: number,
  ): Promise<{
    items: Array<{ id: string; value: unknown }>;
    next: string | null;
  }>;
}

type DomainCheck = (input: {
  delta: PersonalDelta;
  header: Parameters<Validator>[0]['header'];
  sender: Parameters<Validator>[0]['sender'];
}) => boolean | string | Promise<boolean | string>;

interface Mutation {
  entity: string;
  target: string;
  fields: Record<string, unknown>;
  opField?: string;
  deps?: string[];
}

interface ChangeEvent {
  entities: string[];
  targets: string[];
  origin: string;
  records?: Array<{ entity: string; id: string }>;
  reset?: boolean;
  rebuilding?: boolean;
}

interface ScopeStoreOptions {
  scope: string;
  userId: string;
  deviceId: string;
  signPrivate: CryptoKey;
  replica: ReplicaLike;
  keyring: Keyring;
  state: StateFiles;
  members: () => Promise<MembershipStore>;
  validate: DomainCheck;
  validateHistory?: DomainCheck;
  restoreHistory?(history?: unknown[]): Promise<void>;
  now?: () => number;
  limits?: Partial<LogLimits>;
  resolve?: (userId: string) => Promise<MembershipStore | null>;
  capability?: 'write-personal' | 'send-message';
  types?: string[];
  closing?: string[];
  certified?: Certify;
  vault?: QuarantineStore | null;
  onApplied?: (info: {
    delta: PersonalDelta;
    header: Parameters<Validator>[0]['header'];
    text: string;
  }) => void;
}

interface OutboxApi {
  due(limit?: number, relay?: string): Array<OutboxView & { text: string }>;
  nextDue(relay?: string): number | null;
  list(): OutboxView[];
  counts(): Record<OutboxState, number>;
  get(opId: string): OutboxView | null;
  attempt(opId: string): OutboxView;
  relayed(opId: string, target: string): OutboxView;
  applied(opId: string, device: string): OutboxView;
  quarantined(opId: string, device: string, code: string): OutboxView;
  prune(): number;
  flush(): Promise<void>;
}

interface ScopeStore {
  scope: string;
  userId: string;
  deviceId: string;
  open(): Promise<void>;
  close(): Promise<void>;
  commit(
    mutation: Mutation,
    type?: string,
  ): Promise<{
    opId: string;
    ctr: number;
    state: 'committed';
  }>;
  fillMissing(
    mutation: Mutation,
    options?: { wholeRecord?: boolean; confirm?(): Promise<void> },
  ): Promise<
    { state: 'unchanged' } | { opId: string; ctr: number; state: 'committed' }
  >;
  receive(
    items: Array<{ text: string; position: number }>,
    source?: string,
  ): Promise<IngestResult[]>;
  retry(wait?: 'deps' | 'key' | 'head'): Promise<IngestResult[]>;
  query(args?: {
    entity?: string;
    target?: string;
    targets?: string[];
    limit?: number;
    after?: string;
  }): Promise<{
    items: Array<{ id: string; value: unknown }>;
    next: string | null;
  }>;
  cachedBlock(id: string): unknown;
  subscribe(listener: (event: ChangeEvent) => void): () => boolean;
  outbox: OutboxApi;
  snapshot(): Promise<{ opId: string; count: number; parts: number }>;
  importSnapshot(
    texts: string[],
    source?: string,
  ): Promise<{ adopted: number; covered: number; resolved: number }>;
  compact(): Promise<{ horizon: number; count: number }>;
  snapshotInfo(): { count: number; covered: number; parts: number } | null;
  snapshotText(index: number): { text: string; total: number } | null;
  cursor(source?: string): number;
  serve(after: number, limit?: number): Promise<JournalPage>;
  journal(): { count: number; horizon: number };
  find(opIds: Set<string>): Map<string, { deviceId: string; ctr: number }>;
  stats(): {
    entries: number;
    applied: number;
    pending: number;
    rejected: number;
    quarantined: number;
    pendingBytes: number;
    outbox: Record<OutboxState, number>;
  };
  evidence(): Array<Record<string, unknown>>;
  reconcile(history?: unknown[]): Promise<{
    moved: number;
    rebuilt: boolean;
    missing: number;
    held?: number;
  }>;
  release(): Promise<{ released: number; applied: number }>;
  held(): Meta[];
  inspect(id: string): Promise<Record<string, any>>;
  discard(id: string): Promise<Meta>;
  reapply(
    id: string,
    confirm?: { user?: boolean; destructive?: boolean },
  ): Promise<{ ok: boolean; code?: string; opId?: string }>;
  applied(): Entry[];
  isOpen(): boolean;
}

declare const SOURCE: string;
declare const ORIGIN: string;
declare const TYPE: string;

declare function deltaId(opId: string): string;
declare function parseDelta(plaintext: Uint8Array): PersonalDelta | null;
declare function createScopeStore(options: ScopeStoreOptions): ScopeStore;

export {
  PersonalDelta,
  ReplicaLike,
  DomainCheck,
  Mutation,
  ChangeEvent,
  ScopeStoreOptions,
  OutboxApi,
  ScopeStore,
  SOURCE,
  ORIGIN,
  TYPE,
  deltaId,
  parseDelta,
  createScopeStore,
};
