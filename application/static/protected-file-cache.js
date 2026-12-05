import { queueLock } from './queue-lock.js';
import { fail } from './canonical.js';
import { productRecord } from './storage-schema.js';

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
    let after = '';
    for (;;) {
      signal?.throwIfAborted();
      const where = after ? { externalId: { gt: after } } : {};
      const page = await storage.query({
        entity,
        scope,
        where,
        sort: 'externalId',
        limit: PAGE + 1,
      });
      if (page.truncated) fail(busy);
      const records = page.items.slice(0, PAGE).map(productRecord);
      const more = page.items.length > PAGE;
      after = records.at(-1)?.id;
      for (const record of records) await recover(record);
      if (!more) break;
    }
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
