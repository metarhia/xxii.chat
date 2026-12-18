import type {
  comparePeriodRecords,
  compareRecordReference,
  endorseNodeKey,
  EntryProof,
  periodHash,
  PeriodClock,
  PeriodRecord,
  PeriodRestart,
  signRestart,
  verifyEntryProof,
  verifyNodeKeys,
} from 'globalstorage';
import type {
  ClockConfirmation,
  PeriodsApi,
  PeriodsClock,
  PeriodsKey,
  PeriodsState,
} from './periods-api.js';
import type { RecordRef } from './chat-entry.js';

/** The functions of GlobalStorage the checks use. */
interface PeriodLibrary {
  comparePeriodRecords: typeof comparePeriodRecords;
  compareRecordReference: typeof compareRecordReference;
  verifyEntryProof: typeof verifyEntryProof;
  verifyNodeKeys: typeof verifyNodeKeys;
  periodHash: typeof periodHash;
  /** For an administrator's device only. */
  endorseNodeKey: typeof endorseNodeKey;
  signRestart: typeof signRestart;
}

/** The node unit `periods` as the device uses it. */
interface PeriodsNode {
  state(): Promise<PeriodsState>;
  path(args: {
    from?: number;
    to?: number;
  }): Promise<{ records: PeriodRecord[] }>;
  prove(args: { chat: string; seq: number }): Promise<{ proof: EntryProof }>;
  key(): Promise<PeriodsKey>;
  restarts(): Promise<{ restarts: PeriodRestart[] }>;
  notice(args: { record: PeriodRecord }): Promise<boolean>;
  subscribe(): Promise<true>;
  clock(): Promise<PeriodsClock>;
  confirm(args: { time: number }): Promise<PeriodClock>;
  endorse(args: { version: number; signature: string }): Promise<true>;
  restart(args: { restart: PeriodRestart }): Promise<true>;
  confirmations(args: {
    before?: number;
  }): Promise<{ items: ClockConfirmation[]; next: number }>;
  check: PeriodsApi['check'];
  on(
    name: 'closed',
    listener: (data: { records: PeriodRecord[] }) => void,
  ): void;
  on(name: 'clock', listener: (data: PeriodClock) => void): void;
}

/**
 * Something the node said that contradicts what this device kept:
 * `conflict` (another record under a kept seq), `rollback` (no record as
 * new as the kept one), `signature`, `key` (missing endorsement, changed
 * key or history below the highest seen version), `node` (a record of
 * another storage), `previous` (a record that does not link to the one
 * before it), `replaced` (a record signed by a version that does not sign
 * it), `proof` (an entry the signed records do not hold), `reference` (an
 * entry names another record under a seq than the node gives),
 * `unverifiable` (still unverifiable after three tries). `storage`: the
 * node runs a new storage under the same identity. A device that has
 * seen a key version waits for the person to trust the new history.
 */
interface PeriodFinding {
  id: string;
  /** The address of the node. */
  node: string;
  kind:
    | 'conflict'
    | 'rollback'
    | 'signature'
    | 'key'
    | 'node'
    | 'previous'
    | 'replaced'
    | 'proof'
    | 'reference'
    | 'storage'
    | 'unverifiable';
  /** The reason GlobalStorage gave. */
  reason: string;
  /** The seq and start of the record named, 0 and -1 when none. */
  record: number;
  start: number;
  /** The entry of a `proof` or `reference` finding, `''` and 0 else. */
  chat: string;
  seq: number;
  at: number;
  /** A tab showed the notice. */
  noticed: boolean;
  /** When the person trusted the node's history again after it, else 0. */
  settled: number;
}

interface NodeHistoryOverview {
  /** The address of the node in use, or of the last one; `''` if none. */
  node: string;
  /** The storage of that node, from the description it signed. */
  name: string;
  connected: boolean;
  /** Start of the period of the newest record kept, -1 before one. */
  closed: number;
  /** End of that period (ms), 0 when unknown. */
  end: number;
  /** The seq of that record, 0 before one. */
  record: number;
  /** The last time the node's records were accepted, 0 before. */
  checked: number;
  /** When the person last trusted the node's history again, else 0. */
  trustedAt: number;
  /** Newest first, at most 64 for each node. */
  findings: PeriodFinding[];
}

/**
 * The result of a check of one entry. `valid`: the kept record covers
 * the proof. `open`: no closed period covers it yet. `invalid`: a
 * finding is kept; `unknown`: the node's records could not be checked yet;
 * `missing`: the device does not hold the entry; `offline`: no node.
 */
interface EntryCheck {
  result: 'valid' | 'open' | 'invalid' | 'unknown' | 'missing' | 'offline';
  /**
   * With `valid`: `entry` when the proof covers the content the device
   * shows, `link` when only the place of an erased entry was signed.
   */
  proven?: 'entry' | 'link';
  /** The 5-minute period of the entry, 0 when missing. */
  period: number;
  /** The period of the record the proof ends in. */
  start?: number;
  end?: number;
  reason?: string;
}

/** Worker unit `nodehistory`. */
interface NodeHistoryApi {
  overview(): Promise<NodeHistoryOverview>;
  findings(): Promise<PeriodFinding[]>;
  noticed(args: { id: string }): Promise<boolean>;
  check(args: { chat: string; seq: number }): Promise<EntryCheck>;
  /**
   * Only by the person: starts a new chain for the node in use from the key
   * and records it gives now, if they verify. The kept record, key and
   * highest seen version start again. The findings stay. The worker
   * compares stored lists and resumes an interrupted pass on connection.
   * `periods/unverifiable` when the node's records fail their checks.
   */
  trust(args: {
    node: string;
  }): Promise<{ node: string; trustedAt: number; record: number }>;
  /** Administrators, passed to the node; `confirm` names this device's time. */
  clock(): Promise<PeriodsClock>;
  confirm(): Promise<PeriodClock>;
  /**
   * The managing device of an administrator signs the versions of the
   * node's key it has not signed yet.
   */
  endorse(): Promise<{ signed: number }>;
  /**
   * The managing device of an administrator signs that the node goes on
   * from its newest record, after it went back; `periods/unknown` before
   * its first record.
   */
  restart(args: { reason?: string }): Promise<{ seq: number }>;
  confirmations(args: {
    before?: number;
  }): Promise<{ items: ClockConfirmation[]; next: number }>;
  run: PeriodsApi['check'];
}

interface NodeHistoryEvents {
  'nodehistory/finding': PeriodFinding;
  'nodehistory/changed': { node: string };
  /** Passed on from the node to subscribed administrators. */
  'nodehistory/clock': PeriodClock;
}

interface RecoveryProgress {
  personal?: boolean;
  cursor?: string | null;
  chat?: string;
  before?: number;
}

type RecoverLists = (
  name: string,
  progress: RecoveryProgress,
  save: (progress: RecoveryProgress) => Promise<void>,
) => Promise<void>;

interface NodeHistoryOptions {
  localAuthor?(chat: string, author: string): boolean;
  recover?: RecoverLists;
  storage: unknown;
  /**
   * The node in use: its connection, address and the storage it runs
   * (`replica` of its signed description); null without one.
   */
  connection(): {
    client: { active: boolean };
    address: string;
    name: string;
    device?: string;
  } | null;
  /** Without these functions nothing is checked. */
  library: Partial<PeriodLibrary>;
  broadcast<K extends keyof NodeHistoryEvents>(
    name: K,
    data: NodeHistoryEvents[K],
  ): void;
  /** A new finding, as it is told to the tabs. */
  finding?(view: PeriodFinding): void;
  /** The device's signing key, for an administrator's `endorse`, `restart`. */
  signKey?(): Promise<{ privateKey: CryptoKey; publicKey: string } | null>;
  report?(error: unknown): void;
  now?(): number;
  timers?: {
    set(task: () => void, delay: number): unknown;
    clear(id: unknown): void;
  };
}

interface NodeHistory {
  api: NodeHistoryApi;
  /** After a connection: subscribe, fetch and compare the records. */
  connected(): Promise<void>;
  /** Fetch and compare now; one pass at a time. */
  refresh(): Promise<void>;
  /**
   * A chat was opened: check one entry and the record it names, at most
   * once a day.
   */
  opened(chat: string): Promise<void> | null;
  /**
   * The newest record kept from the linked node, or from the last one,
   * for an entry this device signs to name; null without one.
   */
  newest(): Promise<RecordRef | null>;
  close(): void;
}

declare function createNodeHistory(options: NodeHistoryOptions): NodeHistory;

export {
  createNodeHistory,
  EntryCheck,
  NodeHistory,
  NodeHistoryApi,
  NodeHistoryEvents,
  NodeHistoryOptions,
  RecoverLists,
  NodeHistoryOverview,
  PeriodFinding,
  PeriodLibrary,
  PeriodsNode,
};
