import type {
  ConflictChoice,
  ConflictStrategyName,
  ConflictView,
} from './conflict-strategies.js';

interface ConflictSummary {
  id: string;
  entity: string;
  scope: string;
  key: string;
  heads: string[];
  stale: boolean;
  kept: boolean;
  since: number | null;
}

interface ConflictFailure {
  error: { code: string; message: string; changed: boolean };
}

export interface ConflictDescription {
  conflict: ConflictView;
  offered: ConflictChoice[];
  saved: ConflictChoice | null;
  refused: ConflictFailure['error'] | null;
}

interface ConflictResolution {
  id: string;
  key: string;
  strategy: ConflictStrategyName;
  resolver?: string;
  prefer?: string;
  value?: unknown;
}

interface ConflictStorage {
  entity(name: string): { authority?: unknown };
  conflict(id: string): Promise<ConflictView | null>;
  conflicts(query: {
    cursor: string | null;
    limit: number;
  }): Promise<{ items: ConflictSummary[]; cursor: string | null }>;
  resolve(id: string, options: object): Promise<string | null>;
  on(name: string, listener: (event: any) => void): unknown;
  off(name: string, listener: (event: any) => void): unknown;
}

interface ConflictServiceOptions {
  storage: ConflictStorage;
  proxy: {
    register(unit: string, methods: object): unknown;
    broadcast(name: string, data: object): void;
  };
  preferences: { read(key: string): Promise<string | null> };
  report(error: unknown): void;
  resolvers?: readonly string[];
  authority?(entity: string): boolean;
}

interface ConflictService {
  close(): void;
  recovered(ids: string[]): void;
  describe(input: { id: string }): Promise<ConflictDescription | null>;
  list(input?: {
    cursor?: string | null;
  }): Promise<{ items: ConflictSummary[]; cursor: string | null }>;
  resolve(
    input: ConflictResolution,
  ): Promise<
    { status: 'resolved' | 'kept'; head: string | null } | ConflictFailure
  >;
}

export function createConflictService(
  options: ConflictServiceOptions,
): ConflictService;
