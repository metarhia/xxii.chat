import { fail, utf8 } from './canonical.js';
import { productId, productData, productRecord } from './storage-schema.js';
import { isRandomId, isUserId } from './ids.js';

const VERSION = 1;
const KEY_SCOPE = 'local:scope-keys';
const KEY_FILE_MAX_BYTES = 4096;
const STATE_FILE_MAX_BYTES = 33554432;
const COUNTER_BLOCK = 64;
const ENVELOPE_LIMIT = 1024;
const QUERY_LIMIT = 128;
const QUERY_ATTEMPTS = 8;
const STATE_FILES = [
  'log',
  'outbox',
  'counter',
  'envelopes',
  'snapshot',
  'incoming-snapshot',
  'sync',
  'conversations',
  'owed',
  'blocked',
  'quarantine',
  'rebuild',
];
const JOURNAL_FILE = /^journal(-[0-9]{1,9})?$/;

const storedValue = (value, limit) => {
  const record = { ...value, v: VERSION };
  if (utf8(JSON.stringify(record)).length > limit) fail('protected/size');
  return record;
};

const createKeyringStorage = (storage, userId) => {
  const scope = KEY_SCOPE + ':' + userId;
  const entity = 'scope-key';
  return {
    async load() {
      for (let attempt = 0; attempt < QUERY_ATTEMPTS; attempt++) {
        const records = [];
        let cursor;
        let generation;
        for (;;) {
          const page = await storage.query({
            entity,
            scope,
            cursor,
            limit: QUERY_LIMIT,
          });
          if (!Number.isSafeInteger(page.generation) || page.generation < 0) {
            fail('protected/corrupt');
          }
          if (
            page.truncated ||
            (generation !== undefined && page.generation !== generation)
          ) {
            break;
          }
          generation = page.generation;
          for (const row of page.items) {
            const record = productRecord(row);
            if (
              !record ||
              record.entity !== entity ||
              record.scope !== scope ||
              !isRandomId(record.id) ||
              record.data.keyId !== record.id ||
              record.data.v !== VERSION
            ) {
              fail('protected/corrupt');
            }
            records.push(record.data);
          }
          if (page.cursor === null) return records;
          cursor = page.cursor;
        }
      }
      return fail('protected/busy');
    },
    async persist(record) {
      if (!isRandomId(record.keyId)) fail('protected/corrupt');
      const id = productId(entity, scope, record.keyId);
      const value = storedValue(record, KEY_FILE_MAX_BYTES);
      await storage.set(id, productData(entity, record.keyId, value), {
        entity,
        scope,
      });
    },
    async remove(keyId) {
      if (!isRandomId(keyId)) fail('protected/corrupt');
      await storage.delete(productId(entity, scope, keyId));
    },
  };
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

const createScopeState = (storage, userId, area = 'personal') => {
  if (!isUserId(userId)) fail('protected/user');
  const scope = 'local:scope-state:' + userId + ':' + area;
  const entity = 'scope-state';
  const idOf = (name) => {
    if (!STATE_FILES.includes(name) && !JOURNAL_FILE.test(name)) {
      fail('protected/name');
    }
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
  const remove = async (id, revision) => {
    const removed = await storage.delete(id, { revision });
    if (!removed) fail('protected/changed');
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
    async drop(name) {
      const id = idOf(name);
      const revision = await observed(id, name);
      if (revision !== null) await remove(id, revision);
      revisions.set(name, null);
    },
    async reserve(block) {
      const name = 'counter';
      const id = idOf(name);
      for (;;) {
        const row = await load(id, name);
        const previous = row ? row.data.reserved : 0;
        if (
          !Number.isSafeInteger(previous) ||
          previous < 0 ||
          !Number.isSafeInteger(previous + block)
        ) {
          fail('protected/counter');
        }
        const reserved = previous + block;
        const data = productData(entity, name, { v: VERSION, reserved });
        const revision = await storage.set(id, data, {
          entity,
          scope,
          revision: row?.revision ?? null,
        });
        if (revision !== false) {
          revisions.set(name, revision);
          return reserved;
        }
      }
    },
    async clear() {
      // Deleting shifts subsequent offsets. Always consume the first page.
      for (;;) {
        const page = await storage.query({ entity, scope, limit: QUERY_LIMIT });
        if (page.truncated) fail('protected/busy');
        const { items } = page;
        if (items.length === 0) {
          revisions.clear();
          return;
        }
        for (const row of items) {
          await remove(row.id, row.revision);
        }
      }
    },
  };
};

const createCounter = async (state, block = COUNTER_BLOCK) => {
  const stored = await state.read('counter');
  if (!Number.isSafeInteger(block) || block < 1) fail('protected/counter');
  if (
    stored &&
    (!Number.isSafeInteger(stored.reserved) || stored.reserved < 0)
  ) {
    fail('protected/corrupt');
  }
  let reserved = stored?.reserved ?? 0;
  let last = reserved;
  let pending = null;
  const reserve = async () => {
    try {
      reserved = await state.reserve(block);
      last = reserved - block;
    } finally {
      pending = null;
    }
  };
  return {
    async next() {
      for (;;) {
        if (last < reserved) return ++last;
        pending ??= reserve();
        await pending;
      }
    },
    peek: () => ({ last, reserved }),
  };
};

const createEnvelopeQueue = async (state, max = ENVELOPE_LIMIT) => {
  const stored = await state.read('envelopes');
  const items = stored === null ? [] : stored.items;
  if (!Array.isArray(items)) fail('protected/corrupt');
  const queue = items.map((item) => ({ ...item }));
  let sequence = queue.reduce((top, item) => Math.max(top, item.id), 0);
  const save = () => state.write('envelopes', { items: queue });
  const swap = async (items) => {
    const before = queue.splice(0, queue.length, ...items);
    try {
      await save();
    } catch (error) {
      queue.splice(0, queue.length, ...before);
      throw error;
    }
  };
  return {
    async add(entries) {
      const known = new Set(queue.map((item) => item.text));
      const fresh = entries.filter((entry) => !known.has(entry.text));
      if (queue.length + fresh.length > max) fail('protected/envelope-full');
      if (fresh.length === 0) return;
      const added = fresh.map((entry) => ({ id: ++sequence, ...entry }));
      await swap([...queue, ...added]);
    },
    async done(ids) {
      const gone = new Set(ids);
      const kept = queue.filter((item) => !gone.has(item.id));
      if (kept.length !== queue.length) await swap(kept);
    },
    list: (limit = 64) => queue.slice(0, limit).map((item) => ({ ...item })),
    size: () => queue.length,
  };
};

export {
  VERSION,
  COUNTER_BLOCK,
  createKeyringStorage,
  createWriter,
  createScopeState,
  createCounter,
  createEnvelopeQueue,
};
