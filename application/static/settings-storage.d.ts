import type { HistoryStatus } from './chat-history.js';

interface StoragePageHooks {
  history(retry?: boolean): void;
  delete(): unknown;
  reset(): Promise<void>;
  synced?(): Promise<void>;
  identity?(): unknown;
  wipe(): unknown;
  storageDetails(
    signal: AbortSignal,
  ): Promise<{ key: string; label: string; bytes: number }[] | null>;
  measureRecordings(): Promise<{ count: number; bytes: number }>;
  isOffline(): boolean;
  isRecording(): boolean;
}

interface StoragePage extends HTMLElement {
  set hooks(hooks: StoragePageHooks);
  set visible(visible: boolean);
  readonly isCounting: boolean;
  readonly isActive: boolean;
  paint(): void;
  showHistory(status: HistoryStatus): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-settings-storage': StoragePage;
  }
}

export {};
