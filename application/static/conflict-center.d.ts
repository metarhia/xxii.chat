import type { ConflictDescription } from './conflict-service.js';

interface ConflictCenterOptions {
  unit: {
    list(input: { cursor: string | null }): Promise<{
      items: { id: string; key: string; kept: boolean }[];
      cursor: string | null;
    }>;
    describe(input: { id: string }): Promise<ConflictDescription | null>;
    resolve(input: object): Promise<{
      error?: { code: string; message: string; changed: boolean };
    }>;
  };
  report?(error: unknown): void;
  preferences?: { setItem(key: string, value: string): void };
  createDialog?(): EventTarget & {
    id: string | null;
    show(description: ConflictDescription, note?: string): void;
    close(): void;
    set busy(value: boolean);
    set error(text: string);
  };
}

interface ConflictCenter {
  check(): Promise<void>;
  review(): Promise<number>;
  close(): void;
}

export function createConflictCenter(
  options: ConflictCenterOptions,
): ConflictCenter;
export function bindConflicts(
  metacom: {
    api: { conflicts?: any };
    on(name: string, run: () => void): void;
  },
  options?: Partial<ConflictCenterOptions> & {
    onRecovered?(count: number): void;
  },
): ConflictCenter;
