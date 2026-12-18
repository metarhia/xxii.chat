import type {
  EntryProof,
  NodeKeyHistory,
  PeriodClock,
  PeriodProblem,
  PeriodRecord,
  PeriodRestart,
} from 'globalstorage';

/**
 * The clock for administrators, and whether closes stopped after a reader
 * showed that the node went back, until a `restart`. `stoppedEnd` is the
 * end of that record in milliseconds, or zero while closes run.
 */
interface PeriodsClock extends PeriodClock {
  stopped: boolean;
  stoppedEnd: number;
}

/** What every reader may know of the node's periods. */
interface PeriodsState {
  /** The storage that orders the node's lists and signs its records. */
  node: string;
  /** The clock jumped: no period closes until an administrator confirms. */
  held: boolean;
  /** Start of the 5-minute period new entries go into (ms). */
  period: number;
  /** Start of the period of the newest record, -1 before the first. */
  closed: number;
}

/**
 * The key that signs the node's records: every version, oldest first,
 * each with the first record it signs, its endorsement by the version
 * before and the administrator's signature. Empty before the first
 * record. Check it with `verifyNodeKeys` of GlobalStorage.
 */
type PeriodsKey = NodeKeyHistory;

/** An administrator accepted the clock; kept in the node's own list. */
interface ClockConfirmation {
  userId: string;
  deviceId: string;
  /** When it was confirmed (ms). */
  at: number;
  /** The time the node trusted before (ms). */
  from: number;
  /** The clock it accepts (ms); written before the confirmation. */
  to: number;
}

/**
 * A run of `verify` over the whole node, in steps with a pause between
 * them; it goes on after a restart.
 */
interface PeriodsCheckRun {
  started: number;
  /** 0 while it runs. */
  finished: number;
  steps: number;
  /** No problem in a finished run. */
  valid: boolean;
  /** Problems found; `problems` holds the first 100, the log all. */
  count: number;
  problems: PeriodProblem[];
  /** The failure of the newest step, `''` if none; it is tried again. */
  error: string;
}

/**
 * Damage a reader met outside the check: `periods/damaged` from `prove`,
 * `path` or `key`. Fields as in a problem of the check,
 * `at` when it was first met.
 */
interface PeriodsDamage extends PeriodProblem {
  at: number;
}

/**
 * Node unit `periods`. Readers: every signed account on a public node, on
 * a private one the accepted accounts. Limits per account are in
 * `config/periods.js`.
 */
interface PeriodsApi {
  state(): Promise<PeriodsState>;
  /**
   * Without `from` the newest record, none before the first. With it the
   * records from `to`, by default the newest, down to `from`, newest
   * first, up to one page. While the last seq is above `from`, use
   * that seq as `to` for the next page and check the common record.
   * `periods/unknown` for a record not made yet.
   */
  path(args: {
    from?: number;
    to?: number;
  }): Promise<{ records: PeriodRecord[] }>;
  /**
   * Proof of an entry of a chat the account may read by the newest
   * record; `periods/open` while no record covers it.
   */
  prove(args: { chat: string; seq: number }): Promise<{ proof: EntryProof }>;
  key(): Promise<PeriodsKey>;
  /** The administrator's restarts after a node went back. */
  restarts(): Promise<{ restarts: PeriodRestart[] }>;
  /**
   * A record of this node that a reader kept and the node did not make:
   * true when it shows that the node went back, which stops its closes.
   * A record ending more than an hour ahead is ignored.
   */
  notice(args: { record: PeriodRecord }): Promise<boolean>;
  /** `periods/closed` from now on, for this connection. */
  subscribe(): Promise<true>;
  /** Administrators: the clock with both times. */
  clock(): Promise<PeriodsClock>;
  /**
   * Administrators: accept the clock as it reads now, naming the time of
   * the administrator's device; kept. `periods/clock` when the two are
   * more than a minute apart.
   */
  confirm(args: { time: number }): Promise<PeriodClock>;
  /**
   * Administrators: the administrator's signature of a key version, made
   * with `endorseNodeKey` on the device that holds the key.
   */
  endorse(args: { version: number; signature: string }): Promise<true>;
  /** Administrators: a restart signed with `signRestart`. */
  restart(args: { restart: PeriodRestart }): Promise<true>;
  /** Administrators: confirmations, newest first, 64 per page. */
  confirmations(args: {
    before?: number;
  }): Promise<{ items: ClockConfirmation[]; next: number }>;
  /**
   * Administrators: the run of `verify` going on, the newest done and
   * the newest 100 places of damage met by readers, newest first.
   */
  check(): Promise<{
    current: PeriodsCheckRun | null;
    last: PeriodsCheckRun | null;
    damage: PeriodsDamage[];
  }>;
}

interface PeriodsEvents {
  /** Records of one pass that closed periods. */
  'periods/closed': { records: PeriodRecord[] };
  /** Subscribed administrators: the clock jumped and periods wait. */
  'periods/clock': PeriodClock;
  /** Subscribed administrators: the node went back and stopped closing. */
  'periods/rollback': { record: PeriodRecord };
}

export {
  PeriodsClock,
  PeriodsState,
  PeriodsKey,
  ClockConfirmation,
  PeriodsCheckRun,
  PeriodsDamage,
  PeriodsApi,
  PeriodsEvents,
};
