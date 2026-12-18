import type { Storage } from 'globalstorage';
import type { FileItem } from './chat-entry.js';
import type { FileService } from './file-service.js';
import type { PersonalSync } from './personal-sync.js';

interface RecordingMeta {
  id?: string;
  title?: string;
  state?: string;
  mime?: string;
  extension?: string;
  duration?: number;
  started?: number;
  size?: number;
  segments?: unknown[];
  external?: boolean;
  [name: string]: unknown;
}

interface RecordingEntry {
  id: string;
  meta: RecordingMeta;
  open(): Promise<{ size: number; stream(): AsyncIterable<Uint8Array> }>;
}

/** The recordings of this device (`recording-store.js`). */
interface RecordingSource {
  list(args: {
    after?: number;
    limit: number;
  }): Promise<{ items: RecordingEntry[]; next: number | null }>;
  /** A finished recording, or `null`. */
  entry(id: string): Promise<RecordingEntry | null>;
}

/**
 * Personal record `recordings:<id>` with the local id of the recording
 * on the device that made it.
 */
interface RecordingValue {
  name: string;
  kind: 'recording' | 'video';
  file: FileItem;
  duration: number;
  at: number;
}

interface RecordingSync {
  /**
   * Storage `change` events: a `local-recording` that is finished,
   * renamed or deleted.
   */
  changed(event: {
    id: string;
    entity: string;
    scope: string;
    deleted?: boolean;
    origin?: string;
    delta?: { meta?: { state?: string; title?: string } } | null;
  }): void;
  /** All local recordings, page by page: after the start and a change. */
  publish(): Promise<{ added: number; skipped: number; failed: number }>;
  /**
   * Puts one finished recording into the list whatever the settings say,
   * as for a share. True when its record holds a file or was just
   * written; false when it is missing or can not go.
   */
  keep(recording: string): Promise<boolean>;
}

declare function createRecordingSync(options: {
  personal: Pick<PersonalSync['api'], 'query' | 'mutate'>;
  /** `hold` with a worker stream; `publish` of the settings is the choice. */
  files: Pick<FileService, 'hold'> & {
    settings(): Promise<{ publish: { recordings: boolean; media: boolean } }>;
  };
  storage: Storage;
  source: RecordingSource;
  account: () => Promise<{ userId: string; deviceId: string } | null>;
  identity: (() => Promise<{ userId: string; deviceId: string } | null>) & {
    signal?: () => AbortSignal;
  };
  report?: (error: Error) => void;
}): RecordingSync;

export {
  RecordingMeta,
  RecordingEntry,
  RecordingSource,
  RecordingValue,
  RecordingSync,
  createRecordingSync,
};
