'use strict';

const assert = require('node:assert/strict');
const { setTimeout: pause } = require('node:timers/promises');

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

const codeOfTask = (task) => codeOf(Promise.try(task));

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

const createUntil = ({ waitMs, stepMs }) => {
  const until = async (check, what, ms = waitMs) => {
    const started = Date.now();
    for (;;) {
      if (await check()) return;
      if (Date.now() - started > ms) assert.fail(`waited for ${what}`);
      await pause(stepMs);
    }
  };
  return until;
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

const installLive = (t, fields = {}) => {
  const workers = [];
  const tracks = [];
  const installed = {
    MediaStreamTrackProcessor: class {},
    MediaStreamTrackGenerator: class {
      constructor() {
        tracks.push(this);
      }

      stop() {
        this.isStopped = true;
      }
    },
    Worker: class {
      constructor() {
        workers.push(this);
      }

      postMessage(message) {
        this.message = message;
      }

      terminate() {
        this.isEnded = true;
      }
    },
    ...fields,
  };
  Object.assign(globalThis, installed);
  t.after(() => {
    for (const name of Object.keys(installed)) delete globalThis[name];
  });
  return { workers, tracks };
};

module.exports = {
  flush,
  codeOf,
  codeOfTask,
  codeOfSync,
  stubProperty,
  createUntil,
  createStorage,
  createLocks,
  installLive,
};
