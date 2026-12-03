import type { StateFiles } from './protected-storage.js';

interface JournalPage {
  from: number;
  items: string[];
  count: number;
  horizon: number;
}

interface Journal {
  append(texts: string[]): Promise<number>;
  read(after: number, limit?: number, bytes?: number): Promise<JournalPage>;
  redact(isDropped: (text: string) => boolean): Promise<number>;
  compact(upTo: number): Promise<number>;
  reset(to: number): Promise<void>;
  count(): number;
  horizon(): number;
}

declare const CHUNK: number;
declare const MAX_PAGE: number;
declare const MAX_PAGE_BYTES: number;

declare function createJournal(
  state: StateFiles,
  options?: { chunk?: number },
): Promise<Journal>;

export { JournalPage, Journal, CHUNK, MAX_PAGE, MAX_PAGE_BYTES, createJournal };
