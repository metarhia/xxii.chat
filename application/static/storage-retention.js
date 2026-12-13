import { findProductRecord, productData, productId } from './storage-schema.js';

const ENTITY = 'storage-maintenance';
const SCOPE = 'local:maintenance';
const NAME = 'retention';
const SWEEP_INTERVAL = 24 * 60 * 60 * 1000;
const SWEEP_LIMIT = 256;

const createRetentionMarker = (storage) => {
  const find = () =>
    findProductRecord(storage, NAME, { entity: ENTITY, scope: SCOPE });

  const read = async () => {
    const record = await find();
    const at = record?.data.at;
    return Number.isFinite(at) ? at : null;
  };

  const write = async (at) => {
    const existing = await find();
    const id = productId(ENTITY, SCOPE, NAME);
    const data = productData(ENTITY, NAME, { at });
    const options = {
      entity: ENTITY,
      scope: SCOPE,
      sync: 'local',
      revision: existing?.revision,
    };
    if (existing) await storage.set(id, data, options);
    else await storage.insert(data, { ...options, id });
  };

  return { read, write };
};

const createRetention = (options) => {
  const { storage, report, marker = null, now = Date.now } = options;
  const { interval = SWEEP_INTERVAL, limit = SWEEP_LIMIT } = options;
  const controller = new AbortController();
  const { signal } = controller;
  let timer = null;
  let running = null;

  const sweep = async () => {
    let cursor = null;
    do {
      const page = await storage.retain({ cursor, limit, signal });
      cursor = page.cursor;
    } while (cursor !== null);
  };

  const schedule = (delay = interval) => {
    if (signal.aborted) return;
    timer = setTimeout(run, delay);
    timer.unref?.();
  };

  const recorded = async () => {
    if (marker === null) return null;
    try {
      return await marker.read();
    } catch (error) {
      if (!signal.aborted) report(error);
      return null;
    }
  };

  function run() {
    timer = null;
    running = sweep()
      .then(() => marker?.write(now()))
      .catch((error) => {
        if (!signal.aborted) report(error);
      })
      .finally(() => {
        running = null;
        schedule();
      });
  }

  function first() {
    timer = null;
    running = recorded().then((last) => {
      running = null;
      if (signal.aborted) return;
      const wait = last === null ? 0 : last + interval - now();
      if (wait > 0 && wait <= interval) schedule(wait);
      else run();
    });
  }

  const start = () => {
    if (signal.aborted || timer !== null || running !== null) return;
    timer = setTimeout(first, 0);
    timer.unref?.();
  };

  const stop = async () => {
    controller.abort();
    clearTimeout(timer);
    timer = null;
    await running;
  };

  return { start, stop };
};

export { createRetention, createRetentionMarker };
export { SWEEP_INTERVAL, SWEEP_LIMIT };
