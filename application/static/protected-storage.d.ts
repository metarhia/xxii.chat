import type { KeyRecord } from './keyring.js';

interface FileStore {
  read(path: string): Promise<Uint8Array | null>;
  write(path: string, bytes: Uint8Array): Promise<void>;
  remove(path: string): Promise<void>;
  list(path: string): Promise<string[]>;
}

interface KeyringFiles {
  load(): Promise<KeyRecord[]>;
  persist(record: KeyRecord): Promise<void>;
  remove(keyId: string): Promise<void>;
}

type StateName =
  | 'log'
  | 'outbox'
  | 'counter'
  | 'envelopes'
  | 'journal'
  | 'snapshot'
  | 'sync'
  | 'quarantine'
  | 'incoming-snapshot'
  | 'owed'
  | 'blocked'
  | 'conversations'
  | 'rebuild'
  | `journal-${number}`;

interface StateFiles {
  read(name: StateName): Promise<Record<string, any> | null>;
  write(name: StateName, value: Record<string, unknown>): Promise<void>;
  drop(name: StateName): Promise<void>;
  clear(): Promise<void>;
  reserve(block: number): Promise<number>;
}

interface Counter {
  next(): Promise<number>;
  peek(): { last: number; reserved: number };
}

interface QueuedEnvelope {
  id: number;
  text: string;
  recipient: string;
}

interface EnvelopeQueue {
  add(entries: Array<{ text: string; recipient: string }>): Promise<void>;
  done(ids: number[]): Promise<void>;
  list(limit?: number): QueuedEnvelope[];
  size(): number;
}

declare const VERSION: number;
declare const COUNTER_BLOCK: number;

declare function createKeyringStorage(
  storage: import('globalstorage').Storage,
  userId: string,
): KeyringFiles;
declare function createWriter(task: () => Promise<void>): () => Promise<void>;
declare function createScopeState(
  storage: import('globalstorage').Storage,
  userId: string,
  area?: string,
): StateFiles;
declare function createCounter(
  state: StateFiles,
  block?: number,
): Promise<Counter>;
declare function createEnvelopeQueue(
  state: StateFiles,
  max?: number,
): Promise<EnvelopeQueue>;

export {
  FileStore,
  KeyringFiles,
  StateName,
  StateFiles,
  Counter,
  QueuedEnvelope,
  EnvelopeQueue,
  VERSION,
  COUNTER_BLOCK,
  createKeyringStorage,
  createWriter,
  createScopeState,
  createCounter,
  createEnvelopeQueue,
};
