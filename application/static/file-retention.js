const PINNED = Number.MAX_SAFE_INTEGER;
const MIB = 1024 * 1024;
const MIN_CACHE = 256 * MIB;
const DEFAULT_CACHE = 1024 * MIB;
const QUOTA_SHARE = 4;

const cacheLimit = (limit, estimate) => {
  if (limit > 0) return limit;
  if (!estimate) return DEFAULT_CACHE;
  return Math.max(MIN_CACHE, Math.floor(estimate.quota / QUOTA_SHARE));
};

const planEviction = (items, need, isBusy = () => false) => {
  const evict = [];
  let freed = 0;
  for (const item of items) {
    if (freed >= need || item.used === PINNED) break;
    if (isBusy(item)) continue;
    evict.push(item);
    freed += item.size;
  }
  return { evict, freed };
};

export { PINNED, cacheLimit, planEviction };
