'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { identityEnvironment, installation } = require('./fixtures/storage.js');

const serviceOf = async (env) => {
  const { createIdentityService } =
    await import('../application/static/identity.js');
  return createIdentityService({ createEnv: () => env });
};

test('concurrent initialization shares device keys', async () => {
  const env = await identityEnvironment();
  const a = await serviceOf(env);
  const b = await serviceOf(env);
  const [first, second] = await Promise.all([
    a.api.identity(),
    b.api.identity(),
  ]);
  assert.deepEqual(first, second);
  const keys = (await env.storage.keys.list()).filter((key) =>
    key.startsWith('device-'),
  );
  assert.equal(keys.length, 2);
  for (const id of keys) {
    assert.equal(
      (await env.storage.keys.load(id)).privateKey.extractable,
      false,
    );
  }
  assert.equal((await installation(env.storage)).data.deviceId, first.deviceId);
});

test('lost installation preserves its keys', async () => {
  const env = await identityEnvironment();
  const first = await serviceOf(env);
  await first.api.ready();
  const row = await installation(env.storage);
  await env.storage.delete(row.id);
  const lost = await serviceOf(env);
  assert.equal((await lost.api.ready()).state, 'lost');
  assert.equal(await lost.api.identity(), null);
  const reset = await lost.api.reset({ confirm: 'reset-identity' });
  assert.equal(reset.state, 'ready');
  assert.notEqual((await lost.api.identity()).deviceId, row.data.deviceId);
});

test('restart resumes the original device keyset', async () => {
  const env = await identityEnvironment({ persist: async () => false });
  const first = await serviceOf(env);
  const identity = await first.api.identity();
  const row = await installation(env.storage);
  await env.storage.update(row.id, { phase: 'creating' });
  const recovered = await serviceOf(env);
  assert.equal((await recovered.api.identity()).deviceId, identity.deviceId);
  assert.equal((await recovered.api.ready()).persisted, 'denied');
  assert.equal((await installation(env.storage)).data.keyset, row.data.keyset);
});

const unlockKey = () =>
  crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);

test('a locked store reports identity/locked', async () => {
  const env = await identityEnvironment({}, { unlockKey: await unlockKey() });
  const first = await serviceOf(env);
  assert.equal((await first.api.ready()).state, 'ready');
  await env.storage.keys.lock();
  const locked = await serviceOf(env);
  const status = await locked.api.ready();
  assert.equal(status.state, 'locked');
  assert.equal(status.code, 'identity/locked');
  assert.equal(await locked.api.identity(), null);
});

test('identity reads device keys at each use', async () => {
  const env = await identityEnvironment({}, { unlockKey: await unlockKey() });
  const service = await serviceOf(env);
  await service.api.ready();
  const before = await service.use((keys) => keys.signPrivate);
  assert.equal(before.type, 'private');
  await env.storage.keys.lock();
  await assert.rejects(
    service.use((keys) => keys.signPrivate),
    (error) => error.code === 'ELOCKED',
  );
});
