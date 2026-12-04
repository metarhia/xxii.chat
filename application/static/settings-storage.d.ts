interface StoragePageHooks {
  clear(): unknown;
  delete(): unknown;
  reset(): unknown;
  identity?(): unknown;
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
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-settings-storage': StoragePage;
  }
}

export {};
