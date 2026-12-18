'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/account-build.js');
const { identityEnvironment } = require('./fixtures/storage.js');

const STATIC = '../application/static/';

const serviceOf = async (env, extra = {}) => {
  const { createIdentityService } = await import(`${STATIC}identity.js`);
  return createIdentityService({ createEnv: () => env, ...extra });
};

const learnOf = (service) => async (texts) => {
  const state = await service.useAccount((store) => {
    const seq = store.texts().length;
    const page = texts.map((text, i) => {
      const at = seq + i + 1;
      return { seq: at, period: 1, text };
    });
    return store.learn(page);
  });
  return { head: state.head };
};

test('the account list survives reopen and identity reset', async () => {
  const env = await identityEnvironment();
  const service = await serviceOf(env);
  const first = await service.api.identity();
  const lib = await build.load();
  const { createAccountWriter } = await import(`${STATIC}account-writer.js`);
  const append = learnOf(service);
  const writer = createAccountWriter({ identity: service, append });
  const phone = await build.deviceOf(lib, 'persist-phone', 'Phone');
  const pop = await lib.list.signPop({
    userId: first.userId,
    action: 'add',
    device: phone.descriptor,
    signPrivate: phone.keys.signPrivate,
  });
  await writer.add({ device: phone.descriptor, pop });
  const current = await service.api.membership();
  assert.equal(current.state, 'ready');
  assert.equal(current.devices.length, 2);
  const again = await serviceOf(env);
  assert.deepEqual(await again.api.membership(), current);
  const { items } = await env.storage.query({
    entity: 'account-event',
    scope: `local:account:${first.userId}`,
  });
  assert.equal(items.length, 2);
  await again.api.reset({ confirm: 'reset-identity' });
  assert.notEqual((await again.api.identity()).userId, first.userId);
  for (const { id } of items) {
    assert.equal(await env.storage.has(id), true);
  }
});

test('the account source checks the account id on its own', async () => {
  const env = await identityEnvironment();
  assert.throws(() => env.account('../unknown'), { code: 'account/user' });
  const service = await serviceOf(env, {
    createAccount: () => {
      throw new Error('account/unavailable');
    },
  });
  assert.equal((await service.api.ready()).state, 'ready');
  const status = await service.api.membership();
  assert.deepEqual(status, { state: 'error', code: 'account/unavailable' });
});
