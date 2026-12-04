import type { Entry } from './checkpoint.js';
import type { ScopeStore } from './scope-store.js';

declare const ENTITY: string;
declare const CHUNK: number;

declare function mutationsOf(
  eventId: string,
  entries: Entry[],
): Array<{ entity: string; target: string; fields: Record<string, unknown> }>;
declare function assemble(values: unknown[]): Map<string, Entry[]>;
declare function readValues(
  store: Pick<ScopeStore, 'query'>,
): Promise<unknown[]>;

export { ENTITY, CHUNK, mutationsOf, assemble, readValues };
