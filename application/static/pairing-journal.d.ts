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

interface JournalStore {
  read(path: string): Promise<Uint8Array | null>;
  write(path: string, bytes: Uint8Array): Promise<void>;
  remove(path: string): Promise<void>;
  list(path: string): Promise<string[]>;
}

interface Journal {
  get(kind: JournalKind, id: string): Promise<JournalRecord | null>;
  put(record: JournalRecord): Promise<void>;
  drop(kind: JournalKind, id: string): Promise<void>;
  entries(): Promise<Array<{ kind: JournalKind; id: string }>>;
}

declare const VERSION: number;
declare const RETAIN_MS: number;

declare function createJournal(store: JournalStore): Journal;
declare function isStale(record: JournalRecord, now: number): boolean;

export {
  JournalKind,
  JournalRecord,
  JournalStore,
  Journal,
  VERSION,
  RETAIN_MS,
  createJournal,
  isStale,
};
