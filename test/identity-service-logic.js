'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createMemoryStore, createLocks, createStorage } = require('./fakes.js');

const loadService = () => import('../application/static/identity.js');
const loadClient = () => import('../application/static/identity-client.js');
const loadRecords = () => import('../application/static/identity-records.js');

const clientOf = (client, api) =>
  client.createIdentityClient({ api, storage: createStorage() });

const supported = async () => ({ supported: true, suite: 'x', missing: [] });

const setup = () => {
  const store = createMemoryStore();
  const locks = createLocks();
  const persist = async () => true;
  const createEnv = () => ({ store, locks, persist });
  return { store, locks, createEnv };
};

const serviceOf = async (shared, extra = {}) => {
  const { createIdentityService } = await loadService();
  return createIdentityService({
    check: supported,
    createEnv: shared.createEnv,
    ...extra,
  });
};

test('the service creates one verified identity', async () => {
  const shared = setup();
  const service = await serviceOf(shared);
  const state = await service.api.ready();
  assert.equal(state.state, 'ready');
  assert.equal(state.persisted, 'granted');
  assert.equal(state.isNew, true);
  const identity = await service.api.identity();
  const records = await loadRecords();
  const read = await records.readGenesis(identity.genesis);
  assert.equal(read.userId, identity.userId);
  assert.equal(read.state.admin, identity.deviceId);
  const descriptor = await records.readDescriptor(identity.descriptor);
  assert.equal(descriptor.deviceId, identity.deviceId);
  assert.equal(identity.fingerprints.user.length, 4);
  assert.equal(identity.fingerprints.device.length, 4);
  assert.equal(identity.fingerprints.device[0].length, 19);
  const capabilities = await service.api.capabilities();
  assert.deepEqual(capabilities.missing, []);
  assert.equal(capabilities.identity, true);
});

test('reload and concurrent workers see the same identity', async () => {
  const shared = setup();
  const first = await serviceOf(shared);
  const second = await serviceOf(shared);
  const [a, b] = await Promise.all([
    first.api.identity(),
    second.api.identity(),
  ]);
  assert.equal(a.deviceId, b.deviceId);
  assert.equal(a.userId, b.userId);
  const later = await serviceOf(shared);
  const c = await later.api.identity();
  assert.equal(c.deviceId, a.deviceId);
  assert.equal((await later.api.ready()).isNew, false);
});

test('the tab-facing surface has no key bytes or generic crypto', async () => {
  const shared = setup();
  const service = await serviceOf(shared);
  assert.deepEqual(Object.keys(service.api).sort(), [
    'authenticate',
    'capabilities',
    'identity',
    'membership',
    'ready',
    'reset',
    'state',
  ]);
  const results = [
    await service.api.state(),
    await service.api.ready(),
    await service.api.identity(),
    await service.api.capabilities(),
  ];
  const text = JSON.stringify(results);
  const slot = JSON.parse(Buffer.from(shared.store.state.files.get('slot-a')));
  assert.ok(!text.includes(slot.sign.pkcs8));
  assert.ok(!text.includes(slot.enc.pkcs8));
  assert.ok(!text.includes('pkcs8'));
});

test('private keys stay usable only inside the worker', async () => {
  const shared = setup();
  const service = await serviceOf(shared);
  const identity = await service.api.identity();
  const { sign, verifyBytes } = await import('../application/static/suite.js');
  const message = new Uint8Array([1, 2, 3]);
  const signature = await service.use((keys) => {
    assert.equal(keys.signPrivate.extractable, false);
    return sign(keys.signPrivate, 'checkpoint', { n: 1 });
  });
  assert.equal(signature.length, 64);
  assert.ok(identity.deviceId);
  assert.equal(
    await verifyBytes(new Uint8Array(32), message, signature),
    false,
  );
});

test('private keys stay inside the worker', async () => {
  const shared = setup();
  let created = 0;
  const service = await serviceOf(shared, {
    check: async () => ({ supported: false, suite: 'x', missing: ['ed25519'] }),
    createEnv: () => {
      created++;
      return shared.createEnv();
    },
  });
  const state = await service.api.ready();
  assert.equal(state.state, 'unsupported');
  assert.equal(state.code, 'identity/unsupported-crypto');
  assert.deepEqual(state.missing, ['ed25519']);
  assert.equal(created, 0);
  assert.equal(shared.store.state.files.size, 0);
  assert.equal(await service.api.identity(), null);
  assert.equal((await service.api.capabilities()).supported, false);
});

test('unavailable, lost and corrupt storage fail closed', async () => {
  const shared = setup();
  const unavailable = await serviceOf(shared, {
    createEnv: () => ({ store: shared.store }),
  });
  assert.equal((await unavailable.api.ready()).state, 'unavailable');
  assert.equal(shared.store.state.files.size, 0);
  const good = await serviceOf(shared);
  await good.api.ready();
  const files = shared.store.state.files;
  const slot = files.get('slot-a');
  files.set('slot-a', new Uint8Array([123]));
  const corrupt = await serviceOf(shared);
  const state = await corrupt.api.ready();
  assert.equal(state.state, 'corrupt');
  assert.equal(state.code, 'identity/corrupt');
  assert.equal(await corrupt.api.identity(), null);
  files.set('slot-a', slot);
  files.delete('slot-a');
  const lost = await serviceOf(shared);
  assert.equal((await lost.api.ready()).state, 'lost');
  assert.equal(files.has('slot-b'), false);
  assert.equal(files.has('slot-a'), false);
});

test('reset needs confirmation and always makes a new device', async () => {
  const shared = setup();
  const service = await serviceOf(shared);
  const before = await service.api.identity();
  await assert.rejects(service.api.reset({}), { message: 'identity/confirm' });
  await assert.rejects(service.api.reset({ confirm: 'yes' }), {
    message: 'identity/confirm',
  });
  assert.equal((await service.api.identity()).deviceId, before.deviceId);
  const state = await service.api.reset({ confirm: 'reset-identity' });
  assert.equal(state.state, 'ready');
  assert.equal(state.isNew, true);
  const after = await service.api.identity();
  assert.notEqual(after.deviceId, before.deviceId);
  assert.notEqual(after.userId, before.userId);
  const again = await service.api.reset({ confirm: 'reset-identity' });
  assert.equal(again.state, 'ready');
  const last = await service.api.identity();
  assert.notEqual(last.deviceId, after.deviceId);
  assert.notEqual(last.deviceId, before.deviceId);
  const reload = await serviceOf(shared);
  assert.equal((await reload.api.identity()).deviceId, last.deviceId);
});

test('reset recovers a lost identity into a fresh one', async () => {
  const shared = setup();
  const service = await serviceOf(shared);
  await service.api.ready();
  shared.store.state.files.delete('slot-a');
  const lost = await serviceOf(shared);
  assert.equal((await lost.api.ready()).state, 'lost');
  const state = await lost.api.reset({ confirm: 'reset-identity' });
  assert.equal(state.state, 'ready');
  assert.ok((await lost.api.identity()).deviceId);
});

test('the client tracks device hints across identity reset', async () => {
  const shared = setup();
  const service = await serviceOf(shared);
  const { createIdentityClient, hintStatus, HINT_KEY } = await loadClient();
  const storage = createStorage();
  const client = createIdentityClient({ api: service.api, storage });
  const first = await client.sync();
  assert.equal(first.hint, 'new');
  assert.equal(storage.getItem(HINT_KEY), first.identity.deviceId);
  assert.equal((await client.sync()).hint, 'same');
  storage.setItem(HINT_KEY, 'f'.repeat(64));
  const changed = await client.sync();
  assert.equal(changed.hint, 'changed');
  assert.equal(storage.getItem(HINT_KEY), 'f'.repeat(64));
  assert.equal(hintStatus(storage, first.identity.deviceId), 'changed');
  const reset = await client.reset();
  assert.equal(storage.getItem(HINT_KEY), reset.identity.deviceId);
  assert.notEqual(reset.identity.deviceId, first.identity.deviceId);
  assert.notEqual(reset.identity.userId, first.identity.userId);
  assert.equal((await client.sync()).hint, 'same');
});

test('the client confirm word matches the service', async () => {
  const { RESET_CONFIRM } = await loadService();
  const client = await loadClient();
  const calls = [];
  const api = {
    reset: async (args) => calls.push(args),
    identity: async () => null,
  };
  await clientOf(client, api).reset();
  assert.deepEqual(calls, [{ confirm: RESET_CONFIRM }]);
});
