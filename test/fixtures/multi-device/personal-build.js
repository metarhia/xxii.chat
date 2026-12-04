'use strict';

const build = require('./protected-build.js');
const { createMemoryStore, createLocks } = require('../../fakes.js');
const { durable } = require('./replica.js');

const STATIC = build.STATIC;

const load = async () => {
  const lib = await build.load();
  lib.service = await import(STATIC + 'personal-service.js');
  lib.pkeys = await import(STATIC + 'personal-keys.js');
  lib.dservice = await import(STATIC + 'direct-service.js');
  lib.record = await import(STATIC + 'conversation-record.js');
  lib.gs = await import(STATIC + 'globalstorage.js');
  lib.protectedRecords = await import(STATIC + 'protected-records.js');
  lib.admin = await import(STATIC + 'device-admin.js');
  return lib;
};

const copyStore = async (lib, user, count) => {
  const { head } = await user.store.status();
  const all = await user.store.historyTo(head);
  const events = count === undefined ? all : all.slice(0, count);
  const backend = lib.store.createMemoryBackend();
  await lib.store.initStore({ backend, genesis: user.genesis.text });
  const store = await lib.store.openStore({ backend });
  await store.submitChain(events);
  return store;
};

const learn = async (lib, device) => {
  const { head } = await device.user.store.status();
  const events = await device.user.store.historyTo(head);
  await device.store.submitChain(events);
};

const createDevice = async (lib, user, label, extra = {}) => {
  const { known, ...options } = extra;
  const entry = user.devices[label];
  const store = await copyStore(lib, user, known);
  const files = {
    keys: createMemoryStore(),
    state: createMemoryStore(),
  };
  const replicas = new Map();
  let replica = null;
  const locks = createLocks();
  const events = [];
  const device = {};
  const runtime = {
    deviceId: entry.deviceId,
    signPrivate: entry.keys.signPrivate,
    signPublic: entry.keys.signPublic,
    encPrivate: entry.keys.encPrivate,
    encPublic: entry.keys.encPublic,
  };
  const identity = {
    start: async () => {},
    snapshot: () => ({ state: 'ready', code: '' }),
    api: {
      identity: async () => ({
        userId: user.userId,
        deviceId: entry.deviceId,
        genesis: user.genesis.text,
      }),
    },
    use: async (task) => task(runtime),
    useMembership: async (task) => task(device.store),
  };
  const openReplica = async (userId) => {
    if (!replicas.has(userId)) {
      replica ??= durable();
      const { createProtectedRecords } = lib.protectedRecords;
      const scope = lib.scopes.personalScope(userId);
      replicas.set(userId, createProtectedRecords(replica, userId, scope));
    }
    return replicas.get(userId);
  };
  Object.assign(device, {
    label,
    user,
    entry,
    store,
    files,
    replicas,
    locks,
    events,
    identity,
    runtime,
    openReplica,
    reports: [],
  });
  Object.defineProperty(device, 'replica', { get: () => replica });
  device.service = (more = {}) =>
    lib.service.createPersonalService({
      validate: lib.service.defaultValidate,
      identity,
      locks: device.locks,
      files: () => files,
      openReplica,
      broadcast: (name, data) => events.push({ name, data }),
      report: (error) => device.reports.push(error),
      ...options,
      ...more,
    });
  return device;
};

module.exports = {
  ...build,
  load,
  copyStore,
  learn,
  createDevice,
};
