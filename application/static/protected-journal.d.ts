import type { StateFiles } from './protected-storage.js';

interface JournalPage {
  from: number;
  items: string[];
  count: number;
}

interface Journal {
  append(texts: string[]): Promise<number>;
  read(after: number, limit?: number, bytes?: number): Promise<JournalPage>;
  redact(isDropped: (text: string) => boolean): Promise<number>;
  count(): number;
}

declare const CHUNK: number;
declare const MAX_PAGE: number;
declare const MAX_PAGE_BYTES: number;

declare function createJournal(
  state: StateFiles,
  options?: { chunk?: number },
): Promise<Journal>;

export { JournalPage, Journal, CHUNK, MAX_PAGE, MAX_PAGE_BYTES, createJournal };
