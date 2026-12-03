import { deny } from './identity-storage.js';
import { createOpfsStore } from './identity-opfs.js';
import { isUserId } from './ids.js';

const MEMBERSHIP_DIRECTORY = 'membership';
const MEMBERSHIP_LOCK = 'xxii:membership:';

const decoder = new TextDecoder('utf-8', { fatal: true });
const encoder = new TextEncoder();

const createFileBackend = (files, userId) => {
  const pathOf = (key) => `${userId}/${key}`;

  const read = async (key) => {
    const bytes = await files.read(pathOf(key));
    return bytes === null ? null : decoder.decode(bytes);
  };

  const write = (key, text) => files.write(pathOf(key), encoder.encode(text));

  return {
    read,

    async append(key, text) {
      const current = await read(key);
      await write(key, (current ?? '') + text);
    },

    async swap(key, expected, value) {
      const current = await read(key);
      if (current !== expected) return false;
      await write(key, value);
      return true;
    },
  };
};

const createFileLock = (locks, userId) => {
  const name = MEMBERSHIP_LOCK + userId;
  const options = { mode: 'exclusive' };
  return (task) => locks.request(name, options, task);
};

const createMembershipSource = (options = {}) => {
  const { storage = globalThis.navigator?.storage } = options;
  const { locks = globalThis.navigator?.locks } = options;
  if (typeof locks?.request !== 'function') {
    deny('identity/unavailable', 'locks');
  }
  const files = createOpfsStore(storage, MEMBERSHIP_DIRECTORY);
  return (userId) => {
    if (!isUserId(userId)) deny('membership/user', 'id');
    return {
      backend: createFileBackend(files, userId),
      lock: createFileLock(locks, userId),
    };
  };
};

export {
  MEMBERSHIP_DIRECTORY,
  MEMBERSHIP_LOCK,
  createFileBackend,
  createFileLock,
  createMembershipSource,
};
