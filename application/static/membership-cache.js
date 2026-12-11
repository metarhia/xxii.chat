import { fail } from './canonical.js';
import { readStart } from './membership.js';
import { createAnchorBook } from './membership-anchor.js';
import {
  createMemoryBackend,
  initStore,
  openStore,
  queueLock,
} from './membership-store.js';

const DEFAULT_MAX_USERS = 256;
const MAX_PROOF_EVENTS = 64;

const createMembershipCache = (options = {}) => {
  const { max = DEFAULT_MAX_USERS, isPinned = () => false } = options;
  const book = options.book ?? createAnchorBook();
  const entries = new Map();

  const touch = (userId, entry) => {
    entries.delete(userId);
    entries.set(userId, entry);
  };

  const evict = () => {
    for (const userId of entries.keys()) {
      if (entries.size <= max) return;
      if (!isPinned(userId)) entries.delete(userId);
    }
  };

  const create = async (genesis, userId) => {
    const backend = createMemoryBackend();
    await initStore({ backend, genesis, expectedUserId: userId });
    return openStore({ backend, lock: queueLock() });
  };

  const storeFor = async (genesis, userId) => {
    const known = entries.get(userId);
    if (known !== undefined) {
      touch(userId, known);
      return { store: await known, isNew: false };
    }
    const entry = create(genesis, userId);
    touch(userId, entry);
    evict();
    try {
      return { store: await entry, isNew: true };
    } catch (error) {
      if (entries.get(userId) === entry) entries.delete(userId);
      throw error;
    }
  };

  const observe = async (store) => {
    for (const item of await store.checkpoints()) book.learn(item);
  };

  const learn = async ({ genesis, events = [] }) => {
    if (events.length > MAX_PROOF_EVENTS) fail('auth/proof-size');
    const { userId } = await readStart(genesis);
    const { store, isNew } = await storeFor(genesis, userId);
    let count = 0;
    try {
      if (events.length > 0) {
        const { results } = await store.submitChain(events);
        count = results.filter((item) => item.status !== 'duplicate').length;
      }
    } catch (error) {
      if (isNew) entries.delete(userId);
      throw error;
    }
    if (isNew || count > 0) await observe(store);
    return { userId, store, isNew, learned: isNew || count > 0 };
  };

  const get = async (userId) => {
    const entry = entries.get(userId);
    if (entry === undefined) return null;
    touch(userId, entry);
    return entry;
  };

  return {
    book,
    observe,
    learn,
    get,
    has: (userId) => entries.has(userId),
    forget: (userId) => entries.delete(userId),
    size: () => entries.size,
  };
};

export { DEFAULT_MAX_USERS, MAX_PROOF_EVENTS, createMembershipCache };
