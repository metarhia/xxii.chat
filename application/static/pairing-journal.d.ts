type JournalKind = 'admin' | 'join';

interface JournalRecord {
  v?: number;
  t: JournalKind;
  id: string;
  state: string;
  at: number;
  exp?: number;
  [name: string]: unknown;
}

interface Journal {
  get(kind: JournalKind, id: string): Promise<JournalRecord | null>;
  put(record: JournalRecord): Promise<void>;
  drop(kind: JournalKind, id: string): Promise<void>;
  entries(): Promise<Array<{ kind: JournalKind; id: string }>>;
}

declare const VERSION: number;
declare const RETAIN_MS: number;

declare function createPairingJournal(
  storage: import('globalstorage').Storage,
): Journal;
declare function isStale(record: JournalRecord, now: number): boolean;

export {
  JournalKind,
  JournalRecord,
  Journal,
  VERSION,
  RETAIN_MS,
  createPairingJournal,
  isStale,
};
