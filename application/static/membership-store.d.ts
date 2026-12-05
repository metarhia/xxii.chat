import type { MembershipState } from './membership.js';

interface MembershipBackend {
  read(key: string): Promise<string | null>;
  event(position: number): Promise<string | null>;
  appendEvent(position: number, text: string): Promise<void>;
  swap(key: string, expected: string | null, value: string): Promise<boolean>;
}

interface MemoryBackend extends MembershipBackend {
  data: Map<string, string>;
  events: string[];
}

type Lock = <T>(task: () => Promise<T>) => Promise<T>;

type ConflictKind = 'fork' | 'transfer' | 'recovery';

interface Conflict {
  kind: ConflictKind;
  at: string;
  gen: number;
  events: string[];
  tips: string[];
}

interface PendingRecord {
  phase: 'proposed' | 'accepted' | 'committed';
  transfer: string;
  [name: string]: unknown;
}

interface StoreStatus {
  userId: string;
  state: MembershipState;
  head: string;
  gen: number;
  seq: number;
  count: number;
  conflict: Conflict | null;
  orphans: string[];
  pending: PendingRecord | null;
  relinquished: boolean;
  mutable: boolean;
  distribution: boolean;
}

type SubmitStatus = 'accepted' | 'duplicate' | 'orphan' | 'conflict';

interface SubmitResult extends StoreStatus {
  status: SubmitStatus;
  eventId: string;
  text?: string;
}

type HeadRelation = 'current' | 'behind' | 'branch' | 'unknown';

interface HeadInspection extends StoreStatus {
  relation: HeadRelation;
  known: MembershipState | null;
}

interface MembershipStore {
  status(): Promise<StoreStatus>;
  submit(
    input: string | Uint8Array | object,
    options?: { local?: boolean },
  ): Promise<SubmitResult>;
  submitChain(
    inputs: Array<string | Uint8Array | object>,
  ): Promise<StoreStatus & { results: SubmitResult[] }>;
  assessHead(headId: string): Promise<HeadRelation>;
  inspect(headId: string): Promise<HeadInspection>;
  historyTo(id: string): Promise<string[]>;
  swapPending(
    expected: PendingRecord | null,
    next: PendingRecord | null,
  ): Promise<StoreStatus>;
  commitTransition(
    input: string | Uint8Array | object,
    expected: PendingRecord | null,
    committed: PendingRecord,
  ): Promise<StoreStatus & { eventId: string; text: string }>;
  checkpoints(): Promise<
    Array<{ eventId: string; record: Record<string, any> }>
  >;
  resume(): Promise<StoreStatus>;
}

declare function queueLock(): Lock;
declare function createMemoryBackend(): MemoryBackend;
declare function initStore(options: {
  backend: MembershipBackend;
  genesis: string | Uint8Array | object;
  expectedUserId?: string;
}): Promise<void>;
declare function openStore(options: {
  backend: MembershipBackend;
  lock?: Lock;
}): Promise<MembershipStore>;

export {
  MembershipBackend,
  MemoryBackend,
  Lock,
  Conflict,
  ConflictKind,
  PendingRecord,
  StoreStatus,
  SubmitResult,
  HeadRelation,
  HeadInspection,
  MembershipStore,
  queueLock,
  createMemoryBackend,
  initStore,
  openStore,
};
