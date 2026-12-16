'use strict';

const { projection } = require('./replica.js');

const STATIC = '../../../application/static/';

const load = async () => {
  const names = {
    gs: 'globalstorage.js',
    registry: 'personal-registry.js',
    merge: 'personal-merge.js',
    policy: 'personal-policy.js',
    drafts: 'drafts-merge.js',
    state: 'personal-state.js',
  };
  const lib = {};
  for (const [name, file] of Object.entries(names)) {
    lib[name] = await import(STATIC + file);
  }
  return lib;
};

const random = (seed) => {
  let value = seed >>> 0 || 1;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 2 ** 32;
  };
};

const shuffled = (list, seed) => {
  const next = random(seed);
  const items = list.slice();
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
};

const createEvents = () => {
  const map = new Map();
  return {
    map,
    on(name, listener) {
      const set = map.get(name) ?? new Set();
      set.add(listener);
      map.set(name, set);
      return () => set.delete(listener);
    },
    emit(name, data) {
      const set = map.get(name) ?? new Set();
      for (const listener of [...set]) listener(data);
    },
    count() {
      let total = 0;
      for (const set of map.values()) total += set.size;
      return total;
    },
  };
};

const createLocal = (initial = {}) => {
  const store = { ...initial };
  return {
    store,
    acts: [],
    items: (entity) =>
      Object.keys(store[entity] ?? {}).map((id) => ({
        id,
        value: { ...store[entity][id] },
      })),
    act(id, action, ops) {
      this.acts.push({ id, action });
      for (const { entity, target, fields } of ops) {
        store[entity] ??= {};
        store[entity][target] = { ...store[entity][target], ...fields };
      }
    },
  };
};

const createDevice = (lib, name, options = {}) => {
  const { enabled = true, local = createLocal() } = options;
  const { validateDelta } = lib.registry;
  const replica = projection(
    lib.gs,
    (delta) => validateDelta({ delta }) === true,
  );
  const events = createEvents();
  const calls = { query: 0, mutate: 0, state: 0 };
  const api = {
    state: async () => {
      calls.state++;
      return { state: 'ready', scope: 'personal:test', deviceId: name };
    },
    query: async ({ entity, limit = 1024, after }) => {
      calls.query++;
      const ids = [...replica.keys(entity)];
      const start = after === undefined ? 0 : ids.indexOf(after) + 1;
      const page = ids.slice(start, start + limit);
      const items = page.map((id) => ({ id, value: replica.get(id) }));
      const isMore = start + limit < ids.length;
      return { items, next: isMore ? page[page.length - 1] : null };
    },
    mutate: async (args) => {
      const list = args.batch ?? [args];
      calls.batches = (calls.batches ?? 0) + (args.batch ? 1 : 0);
      let done = null;
      for (const { entity, target, fields } of list) {
        calls.mutate++;
        done = replica.assign(entity, target, fields);
        if (done === null) throw new Error('personal/invalid');
      }
      return { opId: done.id, ctr: 1, state: 'committed' };
    },
  };
  let isOn = enabled;
  const state = lib.state.createPersonalState({
    api,
    events,
    isEnabled: () => isOn,
    local,
    device: name,
  });
  return {
    name,
    replica,
    events,
    calls,
    local,
    state,
    api,
    gate: (value) => {
      isOn = value;
    },
  };
};

const createStorage = () => {
  const map = new Map();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, `${value}`),
  };
};

const createUnit = (lib, id = 'dev1') => {
  const device = createDevice(lib, id);
  const events = createEvents();
  const unit = {
    device,
    view: { state: 'ready', scope: 'personal:test', deviceId: id },
    state: async () => unit.view,
    query: (args) => device.api.query(args),
    mutate: (args) => device.api.mutate(args),
    on: (name, listener) => events.on(`personal/${name}`, listener),
    off: (name, listener) =>
      events.map.get(`personal/${name}`)?.delete(listener),
    events,
  };
  return unit;
};

const deltasOf = (device) => device.replica.since(0).deltas;

const deliver = (from, to, seed = 1) => {
  const fresh = to.replica.merge(shuffled(deltasOf(from), seed), 'peer');
  if (fresh.length === 0) return 0;
  const entities = [...new Set(fresh.map((delta) => delta.entity))];
  const targets = fresh.map((delta) => delta.target);
  to.events.emit('personal/changed', { entities, targets, origin: 'peer' });
  return fresh.length;
};

const converge = async (devices, seed = 1) => {
  for (let round = 0; round < 2; round++) {
    for (const a of devices) {
      for (const b of devices) if (a !== b) deliver(a, b, seed + round);
    }
  }
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
};

const settle = () =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

module.exports = {
  load,
  shuffled,
  createLocal,
  createDevice,
  createStorage,
  createUnit,
  deliver,
  converge,
  settle,
};
