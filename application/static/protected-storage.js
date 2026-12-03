import { fail, utf8 } from './canonical.js';
import { isRandomId, isUserId } from './ids.js';

const VERSION = 1;
const KEYRING_DIRECTORY = 'keyring';
const KEY_FILE_MAX_BYTES = 4096;
const STATE_FILE_MAX_BYTES = 33554432;
const COUNTER_BLOCK = 64;
const ENVELOPE_LIMIT = 1024;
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

const decoder = new TextDecoder('utf-8', { fatal: true });

const readJson = async (files, path, limit) => {
  const bytes = await files.read(path);
  if (bytes === null) return null;
  if (bytes.length > limit) fail('protected/corrupt');
  try {
    const value = JSON.parse(decoder.decode(bytes));
    if (value?.v !== VERSION) fail('protected/corrupt');
    return value;
  } catch {
    return fail('protected/corrupt');
  }
};

const writeJson = (files, path, value, limit) => {
  const bytes = utf8(JSON.stringify({ ...value, v: VERSION }));
  if (bytes.length > limit) fail('protected/size');
  return files.write(path, bytes);
};

const createKeyringFiles = (files) => ({
  async load() {
    const names = await files.list(KEYRING_DIRECTORY);
    const records = [];
    for (const name of names.toSorted()) {
      if (!isRandomId(name)) fail('protected/corrupt');
      const path = `${KEYRING_DIRECTORY}/${name}`;
      const record = await readJson(files, path, KEY_FILE_MAX_BYTES);
      if (record === null || record.keyId !== name) fail('protected/corrupt');
      records.push(record);
    }
    return records;
  },

  async persist(record) {
    if (!isRandomId(record.keyId)) fail('protected/corrupt');
    const path = `${KEYRING_DIRECTORY}/${record.keyId}`;
    await writeJson(files, path, record, KEY_FILE_MAX_BYTES);
  },

  remove: async (keyId) => {
    if (!isRandomId(keyId)) fail('protected/corrupt');
    await files.remove(`${KEYRING_DIRECTORY}/${keyId}`);
  },
});

const holdLock = (locks, name) =>
  new Promise((resolve, reject) => {
    const held = Promise.withResolvers();
    const request = locks.request(name, { mode: 'exclusive' }, () => {
      resolve(held.resolve);
      return held.promise;
    });
    Promise.resolve(request).catch(reject);
  });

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

const createStateFiles = (files, userId, area = '') => {
  if (!isUserId(userId)) fail('protected/user');
  const directory = area === '' ? userId : `${userId}/${area}`;
  const pathOf = (name) => `${directory}/${name}`;
  const isName = (name) =>
    STATE_FILES.includes(name) || JOURNAL_FILE.test(name);
  const read = async (name) => {
    if (!isName(name)) fail('protected/name');
    return readJson(files, pathOf(name), STATE_FILE_MAX_BYTES);
  };
  const write = async (name, value) => {
    if (!isName(name)) fail('protected/name');
    await writeJson(files, pathOf(name), value, STATE_FILE_MAX_BYTES);
  };
  return {
    read,
    write,
    drop: async (name) => {
      if (!isName(name)) fail('protected/name');
      await files.remove(pathOf(name));
    },
    clear: async () => {
      for (const name of STATE_FILES) await files.remove(pathOf(name));
      const names = await files.list(directory);
      for (const name of names.filter((item) => JOURNAL_FILE.test(item))) {
        await files.remove(pathOf(name));
      }
    },
  };
};

const createCounter = async (state, block = COUNTER_BLOCK) => {
  const stored = await state.read('counter');
  const isStored = Number.isSafeInteger(stored?.reserved);
  if (stored !== null && !isStored) fail('protected/corrupt');
  let reserved = stored?.reserved ?? 0;
  let last = reserved;
  return {
    async next() {
      if (last >= reserved) {
        const target = last + block;
        await state.write('counter', { reserved: target });
        reserved = target;
      }
      last++;
      return last;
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
  createKeyringFiles,
  holdLock,
  createWriter,
  createStateFiles,
  createCounter,
  createEnvelopeQueue,
};
