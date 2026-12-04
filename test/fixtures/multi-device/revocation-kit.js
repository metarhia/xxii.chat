'use strict';

const build = require('./protected-build.js');
const { projection } = require('./replica.js');

const STATIC = build.STATIC;

const INTERACTIVE = [
  'read-direct',
  'read-personal',
  'receive-call',
  'relay',
  'send-message',
  'store-ciphertext',
  'write-personal',
];

const load = async () => {
  const lib = await build.load();
  lib.checkpoint = await import(STATIC + 'checkpoint.js');
  lib.revocation = await import(STATIC + 'revocation.js');
  lib.quarantine = await import(STATIC + 'quarantine.js');
  lib.recovery = await import(STATIC + 'recovery-apply.js');
  lib.gc = await import(STATIC + 'device-gc.js');
  lib.anchor = await import(STATIC + 'membership-anchor.js');
  lib.auth = await import(STATIC + 'auth.js');
  lib.cache = await import(STATIC + 'membership-cache.js');
  lib.cadence = await import(STATIC + 'anchor-cadence.js');
  lib.gs = await import(STATIC + 'globalstorage.js');
  return lib;
};

const loadMore = async (lib, names) => {
  for (const name of names) lib[name] = await import(STATIC + name + '.js');
  return lib;
};

const storeAt = async (lib, user, count) => {
  const { head } = await user.store.status();
  const all = await user.store.historyTo(head);
  const events = count === undefined ? all : all.slice(0, count);
  const backend = lib.store.createMemoryBackend();
  await lib.store.initStore({ backend, genesis: user.genesis.text });
  const store = await lib.store.openStore({ backend });
  await store.submitChain(events);
  return store;
};

const world = async (lib, labels = ['b', 'c']) => {
  const alice = await build.createUser(lib, 'rev');
  for (const label of labels) await alice.admit(label, INTERACTIVE);
  const scope = lib.scopes.personalScope(alice.userId);
  const key = await build.seedOf(lib, 'rev-content-key');
  const keyId = await build.idOf(lib, 'rev-key-id');
  const rings = new Map();
  for (const label of ['a', ...labels]) {
    const ring = lib.keyring.createKeyring();
    const ref = { scope, owner: alice.userId, epoch: 0, keyId, key, basis: 0 };
    await ring.add(ref);
    rings.set(label, ring);
  }
  const ctx = { lib, alice, scope, rings, counters: new Map(), n: 0 };
  ctx.resolve = build.resolverOf(alice);
  return ctx;
};

const addKey = async (ctx, label, epoch) => {
  const { lib, alice, scope, rings } = ctx;
  const key = await build.seedOf(lib, 'rev-content-key-' + epoch);
  const keyId = await build.idOf(lib, 'rev-key-id-' + epoch);
  const ref = { scope, owner: alice.userId, epoch, keyId, key, basis: epoch };
  await rings.get(label).add(ref);
};

const deltaOf = (opId, target, value, time, replica) => ({
  id: `p-${opId}`,
  entity: 'notes',
  target: `notes:${target}`,
  data: { text: { $lww: { value, time, replica } } },
});

const seal = async (ctx, label, target, value, extra = {}) => {
  const { lib, alice, scope, rings, counters } = ctx;
  const device = alice.devices[label];
  const n = ctx.n++;
  const made = await build.idOf(lib, 'rev-op-' + n);
  const opId = extra.opId ?? made;
  const seed = await build.seedOf(lib, 'rev-salt-' + n);
  const salt = seed.slice(0, 16);
  const ctr = extra.ctr ?? (counters.get(label) ?? 0) + 1;
  counters.set(label, Math.max(ctr, counters.get(label) ?? 0));
  const time = extra.time ?? 1000 + n;
  const delta = deltaOf(opId, target, value, time, label);
  const { state = await alice.state(), ...rest } = extra;
  delete rest.opId;
  delete rest.ctr;
  delete rest.time;
  const sealed = await lib.operations.sealOperation({
    keyring: rings.get(label),
    scope,
    state,
    deviceId: device.deviceId,
    signPrivate: device.keys.signPrivate,
    type: 'delta',
    plaintext: lib.canonical.utf8(JSON.stringify(delta)),
    ctr,
    opId,
    salt,
    ...rest,
  });
  return { ...sealed, delta, label, target, value };
};

const accept = () => true;

const contextOf = (ctx, label, store, extra = {}) => ({
  resolve: async () => store,
  keyring: ctx.rings.get(label),
  validate: accept,
  local: {
    userId: ctx.alice.userId,
    deviceId: ctx.alice.devices[label].deviceId,
  },
  ...extra,
});

const newReplica = (lib) => projection(lib.gs);

const applyTo = (replica) => (opened) => {
  const delta = JSON.parse(new TextDecoder().decode(opened.plaintext));
  replica.merge([delta], 'protected');
};

const viewOf = (replica) => {
  const view = {};
  for (const target of [...replica.keys()].sort()) {
    view[target] = JSON.stringify(replica.get(target));
  }
  return view;
};

const entriesOf = (log, deviceId) =>
  log
    .export()
    .entries.filter((e) => e.status === 'applied')
    .filter((e) => deviceId === undefined || e.deviceId === deviceId)
    .map(({ deviceId, opId, digest }) => ({ deviceId, opId, digest }));

const checkpointAt = async (ctx, entries, scope = ctx.scope) => {
  const { lib, alice } = ctx;
  const admin = alice.devices.a;
  const state = await alice.state();
  const issued = await lib.checkpoint.issueCheckpoint({
    state,
    issuer: admin.deviceId,
    signPrivate: admin.keys.signPrivate,
    scope,
    entries,
    time: build.created + 500,
  });
  await alice.store.submit(issued.event.text);
  return issued;
};

const indexOf = async (lib, alice, store) => {
  const index = lib.checkpoint.createIndex();
  const { head } = await store.status();
  const events = await store.historyTo(head);
  await index.scan(alice.genesis.text, events);
  return index;
};

module.exports = {
  ...build,
  INTERACTIVE,
  load,
  loadMore,
  storeAt,
  world,
  addKey,
  seal,
  contextOf,
  newReplica,
  applyTo,
  viewOf,
  entriesOf,
  checkpointAt,
  indexOf,
};
