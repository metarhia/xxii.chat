type OutboxState =
  | 'committed'
  | 'queued'
  | 'relayed'
  | 'applied'
  | 'quarantined';

interface OutboxView {
  opId: string;
  scope: string;
  state: OutboxState;
  attempts: number;
  next: number;
  relays: string[];
  applied: string[];
  quarantined: string[];
}

interface OutboxSnapshot {
  v: number;
  entries: Array<{
    opId: string;
    scope: string;
    text: string;
    stage: number;
    attempts: number;
    next: number;
    relays: string[];
    applied: string[];
    quarantined: Array<[string, string]>;
  }>;
}

interface Outbox {
  enqueue(item: { opId: string; scope: string; text: string }): OutboxView;
  attempt(opId: string): OutboxView;
  relayed(opId: string, target: string): OutboxView;
  remoteApplied(opId: string, deviceId: string): OutboxView;
  remoteQuarantined(opId: string, deviceId: string, code: string): OutboxView;
  due(limit?: number, relay?: string): Array<OutboxView & { text: string }>;
  nextDue(relay?: string): number | null;
  prune(): number;
  discard(opId: string): void;
  export(): OutboxSnapshot;
  get(opId: string): OutboxView | null;
  size(): number;
  list(): OutboxView[];
  counts(): Record<OutboxState, number>;
}

declare const VERSION: number;
declare const MAX_ENTRIES: number;

declare function createOutbox(options?: {
  max?: number;
  now?: () => number;
  backoff?: { base: number; cap: number };
  relayAfterApply?: boolean;
  snapshot?: OutboxSnapshot;
}): Outbox;

export {
  OutboxState,
  OutboxView,
  OutboxSnapshot,
  Outbox,
  VERSION,
  MAX_ENTRIES,
  createOutbox,
};
