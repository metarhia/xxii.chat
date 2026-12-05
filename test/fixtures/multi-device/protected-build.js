'use strict';

const build = require('./membership-build.js');

const STATIC = build.STATIC;

const load = async () => {
  const lib = await build.addStore(await build.load());
  lib.keyring = await import(STATIC + 'keyring.js');
  lib.envelopes = await import(STATIC + 'key-envelopes.js');
  lib.scopes = await import(STATIC + 'scopes.js');
  lib.ids = await import(STATIC + 'ids.js');
  lib.operation = await import(STATIC + 'operation-auth.js');
  lib.operations = await import(STATIC + 'protected-operation.js');
  lib.log = await import(STATIC + 'protected-log.js');
  lib.direct = await import(STATIC + 'direct-keys.js');
  lib.outbox = await import(STATIC + 'outbox.js');
  return lib;
};

const createUser = async (lib, tag) => {
  const first = await build.deviceOf(lib, tag + '-a', tag + ' laptop');
  const nonce = (await build.seedOf(lib, tag + '-nonce')).slice(0, 16);
  const genesis = await lib.records.createGenesis({
    device: first.body,
    signPrivate: first.keys.signPrivate,
    created: build.created,
    nonce,
  });
  const backend = lib.store.createMemoryBackend();
  await lib.store.initStore({ backend, genesis: genesis.text });
  const store = await lib.store.openStore({ backend });
  const devices = new Map([[first.deviceId, first]]);
  const named = { a: first };
  let tick = 1;
  const status = () => store.status();
  const adminOf = async () => {
    const { state } = await status();
    return { state, admin: devices.get(state.admin) };
  };
  const admit = async (label, perms, history = 'full', kind = 'desktop') => {
    const target = await build.deviceOf(lib, tag + '-' + label, label, kind);
    devices.set(target.deviceId, target);
    named[label] = target;
    const { state, admin } = await adminOf();
    const options = [lib, null, state, admin, target, perms, history, tick++];
    const step = await build.admitStep(...options);
    await store.submit(step.text);
    return target;
  };
  const common = async () => {
    const { state, admin } = await adminOf();
    const time = build.created + 100 + tick++;
    return {
      state,
      issuer: admin.deviceId,
      signPrivate: admin.keys.signPrivate,
      time,
    };
  };
  const revoke = async (label) => {
    const options = await common();
    const device = named[label].deviceId;
    const step = await lib.membership.createRevoke({
      ...options,
      device,
      reason: 'lost',
    });
    await store.submit(step.text);
  };
  const setPerms = async (label, perms) => {
    const options = await common();
    const device = named[label].deviceId;
    const step = await lib.membership.createPermissions({
      ...options,
      device,
      perms,
    });
    await store.submit(step.text);
  };
  return {
    tag,
    userId: genesis.userId,
    genesis,
    store,
    devices: named,
    status,
    admit,
    revoke,
    setPerms,
    state: async () => (await status()).state,
  };
};

const resolverOf = (...users) => {
  const map = new Map(users.map((user) => [user.userId, user.store]));
  return async (userId) => map.get(userId) ?? null;
};

const localOf = (user, label) => ({
  userId: user.userId,
  deviceId: user.devices[label].deviceId,
  encKeys: user.devices[label].keys.encKeys,
});

const senderOf = async (user, label) => ({
  deviceId: user.devices[label].deviceId,
  signPrivate: user.devices[label].keys.signPrivate,
  state: await user.state(),
});

module.exports = { ...build, load, createUser, resolverOf, localOf, senderOf };
