import type { FileService, FileListItem } from './file-service.js';
import type { Storage } from 'globalstorage';

interface RecordingMeta {
  id?: string;
  title?: string;
  state?: string;
  mime?: string;
  extension?: string;
  duration?: number;
  size?: number;
  segments?: unknown[];
  external?: boolean;
  [name: string]: unknown;
}

interface RecordingEntry {
  id: string;
  meta: RecordingMeta;
  open(): Promise<{ size: number; stream(): ReadableStream<Uint8Array> }>;
}

interface RecordingSource {
  list(): Promise<RecordingEntry[]>;
  has(id: string): Promise<boolean>;
}

interface RecordingSync {
  publish(): Promise<{ added: number; skipped: number; failed: number }>;
  remote(): Promise<FileListItem[]>;
  allow(account: { userId: string; deviceId: string }): Promise<unknown>;
}

declare function kindOf(id: string): 'recording' | 'video';
declare function isEligible(entry: {
  id: string;
  meta: RecordingMeta;
}): boolean;
declare function createRecordingSync(options: {
  service: Pick<FileService, 'add' | 'list' | 'settings'>;
  storage: Storage;
  source: RecordingSource;
  account: () => Promise<{ userId: string; deviceId: string } | null>;
  identity: () => Promise<{ userId: string; deviceId: string } | null>;
  report?: (error: Error) => void;
}): RecordingSync;

export {
  RecordingMeta,
  RecordingEntry,
  RecordingSource,
  RecordingSync,
  kindOf,
  isEligible,
  createRecordingSync,
};
