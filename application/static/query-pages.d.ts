import type { Query, QueryItem, QueryResult, Storage } from 'globalstorage';

export interface QueryPageOptions {
  permit?: NonNullable<Parameters<Storage['query']>[1]>['permit'];
  signal?: AbortSignal;
}

export const BUSY_RETRIES: number;

export function pause(ms: number, signal?: AbortSignal): Promise<void>;

export function queryPage(
  storage: Storage,
  query: Query,
  options: QueryPageOptions,
): Promise<QueryResult>;

export function forEachPage(
  storage: Storage,
  query: Query,
  options: QueryPageOptions,
  visit: (items: QueryItem[]) => void | Promise<void>,
): Promise<void>;
