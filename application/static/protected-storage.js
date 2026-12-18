import { fail, utf8 } from './canonical.js';
import { productId, productData, productRecord } from './storage-schema.js';
import { isUserId } from './ids.js';

const VERSION = 1;
const STATE_FILE_MAX_BYTES = 33554432;
const STATE_FILES = ['conversations'];

const storedValue = (value, limit) => {
  const record = { ...value, v: VERSION };
  if (utf8(JSON.stringify(record)).length > limit) fail('protected/size');
  return record;
};

const createWriter = (task) => {
  let running = null;
  let again = false;
  const loop = async () => {
    await null;
    try {
      do {
        again = false;
        await task();
      } while (again);
    } finally {
      running = null;
    }
  };
  return () => {
    if (running !== null) {
      again = true;
      return running;
    }
    running = loop();
    return running;
  };
};

const createScopeState = (storage, userId, area) => {
  if (!isUserId(userId)) fail('protected/user');
  const scope = `local:scope-state:${userId}:${area}`;
  const entity = 'scope-state';
  const idOf = (name) => {
    if (!STATE_FILES.includes(name)) fail('protected/name');
    return productId(entity, scope, name);
  };
  const revisions = new Map();
  const load = async (id, name) => {
    const current = await storage.readRecord(id);
    const row = productRecord(current);
    if (
      current &&
      (!row ||
        row.id !== name ||
        row.scope !== scope ||
        row.entity !== entity ||
        row.data.v !== VERSION)
    ) {
      fail('protected/corrupt');
    }
    return row;
  };
  const observed = async (id, name) => {
    if (revisions.has(name)) return revisions.get(name);
    const row = await load(id, name);
    return row?.revision ?? null;
  };
  return {
    async read(name) {
      const row = await load(idOf(name), name);
      revisions.set(name, row?.revision ?? null);
      return row?.data ?? null;
    },
    async write(name, value) {
      const id = idOf(name);
      const revision = await observed(id, name);
      const data = productData(
        entity,
        name,
        storedValue(value, STATE_FILE_MAX_BYTES),
      );
      const next = await storage.set(id, data, { entity, scope, revision });
      if (next === false) fail('protected/changed');
      revisions.set(name, next);
    },
  };
};

export { createWriter, createScopeState };
