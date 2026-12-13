interface RetentionStorage {
  retain(options: {
    cursor: string | null;
    limit: number;
    signal: AbortSignal;
  }): Promise<{ cursor: string | null }>;
}

interface RetentionOptions {
  storage: RetentionStorage;
  report(error: unknown): void;
  marker?: RetentionMarker | null;
  now?(): number;
  interval?: number;
  limit?: number;
}

interface RetentionMarker {
  read(): Promise<number | null>;
  write(time: number): Promise<void>;
}

interface Retention {
  start(): void;
  stop(): Promise<void>;
}

export function createRetentionMarker(storage: object): RetentionMarker;
export function createRetention(options: RetentionOptions): Retention;
export const SWEEP_INTERVAL: number;
export const SWEEP_LIMIT: number;
