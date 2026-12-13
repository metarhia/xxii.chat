import type { TransportDescription } from './transport-protection.js';
import type {
  TransportKind,
  DevelopmentConfig,
} from './transport-protection.js';

interface BlockingNotice {
  readonly name: string;
  readonly code: string;
  readonly label: string;
  readonly detail: string;
  readonly retry: boolean;
  readonly review: boolean;
}

interface ProtectionSummary {
  readonly level: TransportDescription['level'];
  readonly label: string;
  readonly notice: string;
  readonly blocking: BlockingNotice | null;
  readonly descriptions: TransportDescription[];
}

interface ProtectionFacts {
  protection: unknown;
  connected?: boolean;
  kind?: TransportKind;
  owner?: string;
  until?: number;
  connecting?: boolean;
  retry?: (() => void) | null;
}

interface EntryState {
  readonly description: TransportDescription;
  readonly until: number;
  readonly canRetry: boolean;
}

interface EntryHandle {
  update(facts: ProtectionFacts): void;
  release(): void;
}

interface WatchOptions {
  kind?: TransportKind;
  proxied?: boolean;
  retry?: (() => void) | null;
}

interface ProtectionSource {
  readonly active?: boolean;
  readonly protection: unknown;
  on(name: string, listener: (value?: any) => void): void;
  off(name: string, listener: (value?: any) => void): void;
}

declare class ProtectionBoard {
  readonly summary: ProtectionSummary;
  describe(name: string): TransportDescription | null;
  describeOwner(owner: string): TransportDescription | null;
  annotate(text: string, owner: string): string;
  state(name: string): EntryState | null;
  retry(name: string): boolean;
  pin(name: string, fingerprint: string): void;
  track(name: string, facts: ProtectionFacts): EntryHandle;
  configure(development?: DevelopmentConfig | null): void;
  set(key: string, facts: ProtectionFacts): void;
  remove(key: string): void;
  watch(
    key: string,
    connection: ProtectionSource,
    options?: WatchOptions,
  ): () => void;
  on(name: 'change', listener: (summary: ProtectionSummary) => void): void;
  on(name: 'update', listener: (name: string) => void): void;
  off(name: 'change', listener: (summary: ProtectionSummary) => void): void;
  off(name: 'update', listener: (name: string) => void): void;
}

declare function createProtectionBoard(): ProtectionBoard;
declare const protectionBoard: ProtectionBoard;

export {
  BlockingNotice,
  EntryState,
  EntryHandle,
  ProtectionSummary,
  ProtectionFacts,
  WatchOptions,
  ProtectionSource,
  ProtectionBoard,
  createProtectionBoard,
  protectionBoard,
};
