/** `used` of a file that waits to be sent: it sorts last and stays. */
declare const PINNED: number;

interface CachedItem {
  size: number;
  /** Last use, ms, or `PINNED`. */
  used: number;
}

/** `limit` 0 takes a quarter of the storage quota. */
declare function cacheLimit(
  limit: number,
  estimate: { quota: number } | null,
): number;

/** `items` least used first; stops at the first pinned item. */
declare function planEviction<T extends CachedItem>(
  items: T[],
  need: number,
  isBusy?: (item: T) => boolean,
): { evict: T[]; freed: number };

export { PINNED, CachedItem, cacheLimit, planEviction };
