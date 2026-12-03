'use strict';

const flush = () => new Promise((resolve) => setImmediate(resolve));

const createStorage = (entries = {}) => {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, `${value}`),
  };
};

class Crash extends Error {}

const createMemoryStore = (files = new Map()) => {
  const state = { files, writes: 0, armed: -1, isTearing: false };
  const crashes = () => {
    const isNow = state.armed === state.writes;
    state.writes++;
    return isNow;
  };
  const store = {
    state,
    arm(index, isTearing = false) {
      state.writes = 0;
      state.armed = index;
      state.isTearing = isTearing;
    },
    disarm() {
      state.armed = -1;
    },
    async read(name) {
      const bytes = state.files.get(name);
      return bytes === undefined ? null : bytes.slice();
    },
    async write(name, bytes) {
      if (crashes()) {
        if (state.isTearing) {
          state.files.set(name, bytes.slice(0, bytes.length >> 1));
        }
        throw new Crash('crash');
      }
      state.files.set(name, bytes.slice());
    },
    async remove(name) {
      if (crashes()) throw new Crash('crash');
      state.files.delete(name);
    },
    async list(directory) {
      const prefix = directory ? `${directory}/` : '';
      const names = [];
      for (const name of state.files.keys()) {
        if (!name.startsWith(prefix)) continue;
        const rest = name.slice(prefix.length);
        if (rest && !rest.includes('/')) names.push(rest);
      }
      return names;
    },
  };
  return store;
};

class FakeFileHandle {
  constructor(entries, name) {
    this.kind = 'file';
    this.entries = entries;
    this.name = name;
  }

  async getFile() {
    const bytes = this.entries.get(this.name);
    return {
      size: bytes.length,
      arrayBuffer: async () => bytes.slice().buffer,
      text: async () => Buffer.from(bytes).toString('utf8'),
    };
  }

  async createWritable() {
    let pending = new Uint8Array(0);
    return {
      write: async (bytes) => {
        pending = Uint8Array.from(bytes);
      },
      close: async () => {
        this.entries.set(this.name, pending);
      },
    };
  }
}

const notFound = () => {
  const error = new Error('missing');
  error.name = 'NotFoundError';
  return error;
};

class FakeDirectoryHandle {
  constructor() {
    this.kind = 'directory';
    this.entries = new Map();
  }

  async getDirectoryHandle(name, options = {}) {
    const found = this.entries.get(name);
    if (found instanceof FakeDirectoryHandle) return found;
    if (found || !options.create) throw notFound();
    const created = new FakeDirectoryHandle();
    this.entries.set(name, created);
    return created;
  }

  async getFileHandle(name, options = {}) {
    const found = this.entries.get(name);
    if (found instanceof FakeDirectoryHandle) throw notFound();
    if (found === undefined && !options.create) throw notFound();
    if (found === undefined) this.entries.set(name, new Uint8Array(0));
    return new FakeFileHandle(this.entries, name);
  }

  async removeEntry(name) {
    if (!this.entries.delete(name)) throw notFound();
  }

  async *keys() {
    yield* this.entries.keys();
  }

  async *values() {
    for (const [name, entry] of this.entries) {
      const isDirectory = entry instanceof FakeDirectoryHandle;
      yield isDirectory ? entry : new FakeFileHandle(this.entries, name);
    }
  }
}

const createOpfsRoot = () => new FakeDirectoryHandle();

const createOpfsStorage = (root = createOpfsRoot()) => ({
  root,
  getDirectory: async () => root,
});

const createLocks = () => {
  const tails = new Map();
  const locks = { held: 0, maxHeld: 0, requests: [] };
  locks.request = async (name, options, run) => {
    locks.requests.push({ name, mode: options?.mode });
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
  createStorage,
  Crash,
  createMemoryStore,
  createLocks,
  createOpfsRoot,
  createOpfsStorage,
};
