'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createStorage } = require('./fakes.js');
const { identityEnvironment, installation } = require('./fixtures/storage.js');

const loadService = () => import('../application/static/identity.js');
const loadClient = () => import('../application/static/identity-client.js');
const loadRecords = () => import('../application/static/identity-records.js');
const loadList = () => import('../application/static/account-list.js');

const supported = async () => ({ supported: true, suite: 'x', missing: [] });

const setup = async () => {
  const env = await identityEnvironment();
  return { ...env, createEnv: () => env };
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
  const shared = await setup();
  const service = await serviceOf(shared);
  const state = await service.api.ready();
  assert.equal(state.state, 'ready');
  assert.equal(state.persisted, 'granted');
  assert.equal(state.isNew, true);
  const identity = await service.api.identity();
  const records = await loadRecords();
  const list = await loadList();
  const read = await list.startState(identity.genesis);
  assert.equal(read.eventId, identity.userId);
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

test('a reloaded worker sees the same identity', async () => {
  const shared = await setup();
  const first = await serviceOf(shared);
  const a = await first.api.identity();
  const later = await serviceOf(shared);
  const c = await later.api.identity();
  assert.equal(c.deviceId, a.deviceId);
  assert.equal((await later.api.ready()).isNew, false);
});

test('the tab-facing surface has no key bytes or generic crypto', async () => {
  const shared = await setup();
  const service = await serviceOf(shared);
  assert.deepEqual(Object.keys(service.api).sort(), [
    'capabilities',
    'credential',
    'identity',
    'membership',
    'ready',
    'reset',
    'sign',
    'state',
  ]);
  const results = [
    await service.api.state(),
    await service.api.ready(),
    await service.api.identity(),
    await service.api.capabilities(),
  ];
  const text = JSON.stringify(results);
  for (const name of await shared.storage.keys.list()) {
    if (!name.startsWith('device-')) continue;
    const key = await shared.storage.keys.export(name, 'pem', {
      private: true,
    });
    assert.ok(!text.includes(key));
  }
  assert.ok(!text.includes('pkcs8'));
});

test('unsupported crypto creates nothing', async () => {
  const shared = await setup();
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
  assert.equal(await installation(shared.storage), undefined);
  assert.equal(await service.api.identity(), null);
  assert.equal((await service.api.capabilities()).supported, false);
});

test('unavailable, lost and corrupt storage fail closed', async () => {
  const shared = await setup();
  const unavailable = await serviceOf(shared, {
    createEnv: () => ({ storage: shared.storage }),
  });
  assert.equal((await unavailable.api.ready()).state, 'unavailable');
  assert.equal(await installation(shared.storage), undefined);
  const good = await serviceOf(shared);
  await good.api.ready();
  const row = await installation(shared.storage);
  await shared.storage.update(row.id, { phase: 'damaged' });
  const corrupt = await serviceOf(shared);
  assert.equal((await corrupt.api.ready()).state, 'corrupt');
  assert.equal(await corrupt.api.identity(), null);
  await shared.storage.update(row.id, { phase: 'ready' });
  const name = (await shared.storage.keys.list()).find((key) =>
    key.endsWith('-sign'),
  );
  await shared.storage.keys.remove(name);
  const lost = await serviceOf(shared);
  assert.equal((await lost.api.ready()).state, 'lost');
  assert.equal(await shared.storage.keys.load(name), null);
});

test('reset needs confirmation and always makes a new device', async () => {
  const shared = await setup();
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

test('the client tracks device hints across identity reset', async () => {
  const shared = await setup();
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

test('the credential names the device and its place in the list', async () => {
  const shared = await setup();
  const service = await serviceOf(shared);
  const identity = await service.api.identity();
  const scope = 'mesh:test';
  const credential = await service.api.credential({ scope });
  const { readCredential } =
    await import('../application/static/device-credential.js');
  assert.deepEqual(readCredential(credential), credential);
  assert.equal(credential.userId, identity.userId);
  assert.equal(credential.seq, 1);
  assert.equal(credential.head, identity.userId);
  assert.equal(credential.scope, scope);
  assert.deepEqual(credential.descriptor, identity.descriptor);
  await assert.rejects(service.api.credential({ scope: '' }), {
    code: 'peer/scope',
  });
});
