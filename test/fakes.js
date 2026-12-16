'use strict';

const flush = () =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

const codeOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

const codeOfSync = (task) => {
  try {
    task();
  } catch (error) {
    return error.code;
  }
  return '';
};

const stubProperty = (t, owner, name, value) => {
  const saved = Object.getOwnPropertyDescriptor(owner, name);
  Object.defineProperty(owner, name, { configurable: true, value });
  t.after(() => {
    if (saved) Object.defineProperty(owner, name, saved);
    else Reflect.deleteProperty(owner, name);
  });
};

const createStorage = (entries = {}) => {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, `${value}`),
  };
};

const createLocks = () => {
  const tails = new Map();
  const locks = { held: 0, maxHeld: 0, requests: [] };
  locks.request = async (name, options, run) => {
    if (typeof options === 'function') run = options;
    locks.requests.push({ name, mode: options?.mode ?? 'exclusive' });
    const previous = tails.get(name) ?? Promise.resolve();
    let release = null;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    tails.set(
      name,
      previous.then(() => gate),
    );
    await previous;
    locks.held++;
    locks.maxHeld = Math.max(locks.maxHeld, locks.held);
    try {
      return await run();
    } finally {
      locks.held--;
      release();
    }
  };
  return locks;
};

module.exports = {
  flush,
  codeOf,
  codeOfSync,
  stubProperty,
  createStorage,
  createLocks,
};
