import { queueLock } from './queue-lock.js';
import { fail } from './canonical.js';
import { productRecord } from './storage-schema.js';
import { forEachPage } from './query-pages.js';

const PAGE = 64;
const MAX_WRITES = 16;

const createProtectedFileCache = (options) => {
  const { storage, entity, storageScope, cache, recover, signal, busy } =
    options;
  const run = queueLock({ limit: MAX_WRITES, busy: () => fail(busy) });
  const { flush } = run;
  let opening = null;
  let hydrated = false;

  const hydrate = async () => {
    cache.clear();
    const scope = await storageScope();
    const query = { entity, scope, limit: PAGE };
    await forEachPage(storage, query, { signal }, async (items) => {
      for (const item of items) await recover(productRecord(item));
    });
    hydrated = true;
  };

  const open = () => {
    signal?.throwIfAborted();
    opening ??= hydrate().catch((error) => {
      cache.clear();
      opening = null;
      throw error;
    });
    return opening;
  };

  const serial = (operation) =>
    run(async () => {
      await open();
      signal?.throwIfAborted();
      return operation();
    });

  return { open, serial, flush, ready: () => hydrated && !signal?.aborted };
};

export { createProtectedFileCache };
