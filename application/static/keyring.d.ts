interface KeyRef {
  readonly scope: string;
  readonly owner: string;
  readonly epoch: number;
  readonly keyId: string;
}

interface KeyRecord {
  v: number;
  scope: string;
  owner: string;
  epoch: number;
  keyId: string;
  key: string;
  basis: number;
  local: boolean;
  shared: string[];
}

interface KeyItem {
  scope: string;
  owner: string;
  epoch: number;
  keyId: string;
  key: Uint8Array;
  basis?: number;
  local?: boolean;
}

interface KeyMeta {
  basis: number;
  local: boolean;
  shared: Set<string>;
}

interface ArchiveItem {
  scope: string;
  epoch: number;
  key: Uint8Array;
}

interface Keyring {
  size(): number;
  scopes(): string[];
  find(scope: string, keyId: string): KeyRef | null;
  chain(scope: string, owner: string): KeyRef[];
  latest(scope: string, owner: string): KeyRef | null;
  owners(scope: string): string[];
  material(ref: KeyRef): Uint8Array;
  add(item: KeyItem): Promise<{ ref: KeyRef; isNew: boolean }>;
  generate(options: {
    scope: string;
    owner: string;
    epoch?: number;
    basis?: number;
  }): Promise<KeyRef>;
  markShared(ref: KeyRef, tokens: string[]): Promise<void>;
  meta(ref: KeyRef): KeyMeta;
  forget(scope: string): Promise<number>;
  archiveItems(scope?: string): ArchiveItem[];
  restoreItems(items: ArchiveItem[]): Promise<number>;
}

declare const MAX_KEYS: number;

declare function createKeyring(options?: {
  records?: KeyRecord[];
  persist?: (record: KeyRecord) => Promise<void>;
  remove?: (keyId: string) => Promise<void>;
}): Keyring;

export {
  KeyRef,
  KeyRecord,
  KeyItem,
  KeyMeta,
  ArchiveItem,
  Keyring,
  MAX_KEYS,
  createKeyring,
};
