'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { identityEnvironment } = require('./fixtures/storage.js');
const loadRecordingFiles = () =>
  import('../application/static/recording-files.js');

test('recording routes cannot name the identity directory', async () => {
  const { routeOf } = await loadRecordingFiles();
  for (const path of [
    '/recordings/identity/slot-a',
    '/recordings/../identity/slot-a',
    '/recordings/%2e%2e/identity/slot-a',
    '/recordings/r1/../../identity/slot-a',
    '/recordings/r1/slot-a',
  ]) {
    const route = routeOf(path);
    const isScoped = route === null || route.id.length > 0;
    assert.equal(isScoped, true, path);
    if (route) assert.ok(!route.id.includes('.') && !route.id.includes('/'));
  }
  assert.equal(routeOf('/recordings/identity'), null);
});

test('reset preserves unrelated records and binaries', async () => {
  const env = await identityEnvironment();
  const { createIdentityService } =
    await import('../application/static/identity.js');
  const id = await env.storage.insert({ retained: true });
  const draft = await env.storage.binary.open({ namespace: 'unrelated' });
  await draft.write(new Uint8Array([1, 2]), 0);
  const ref = await draft.seal();
  await draft.close();
  const service = createIdentityService({ createEnv: () => env });
  const before = await service.api.identity();
  await service.api.reset({ confirm: 'reset-identity' });
  assert.notEqual((await service.api.identity()).deviceId, before.deviceId);
  assert.deepEqual(await env.storage.get(id), { retained: true });
  assert.equal(await env.storage.binary.has(ref), true);
});
