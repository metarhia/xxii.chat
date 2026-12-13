interface StaleState {
  reason: 'absence' | 'horizon';
  since: number | null;
  unsent: boolean;
}

interface StaleStorage {
  on(name: string, listener: (event: any) => void): unknown;
  off(name: string, listener: (event: any) => void): unknown;
}

interface StaleHandlers {
  stale(state: StaleState): void;
  recovered(event: { replica: string; conflicts: string[] }): void;
}

export function staleLines(stale: StaleState | null | undefined): string[];
export const QUIET_PERIOD: number;
export function createStaleAnnouncer(options: {
  show(text: string): void;
  hide(): void;
  now?(): number;
  quiet?: number;
}): { update(stale: StaleState | null | undefined): void; dismiss(): void };
export function staleText(stale: StaleState | null | undefined): string;
export function sameStale(
  left: StaleState | null | undefined,
  right: StaleState | null | undefined,
): boolean;
export function watchStale(
  storage: StaleStorage,
  handlers: StaleHandlers,
): () => void;
