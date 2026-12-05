'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/membership-build.js');
const { identityEnvironment } = require('./fixtures/storage.js');
const serviceOf = async (env, extra = {}) => {
  const { createIdentityService } =
    await import('../application/static/identity.js');
  return createIdentityService({ createEnv: () => env, ...extra });
};

const admitDevice = async (service, lib, target, perms) => {
  const issued = await service.use(async (keys) =>
    service.useMembership(async (store) => {
      const { state } = await store.status();
      const admission = await build.idOf(lib, 'admission-' + target.label);
      const pop = await lib.membership.signAdmitPop(
        target.keys.signPrivate,
        state,
        admission,
        target.deviceId,
      );
      const answerEnc = (challenge, binding) =>
        lib.records.answerEnc(target.keys.encKeys, binding, challenge);
      return lib.membership.createAdmit({
        state,
        issuer: keys.deviceId,
        signPrivate: keys.signPrivate,
        device: target.record,
        perms,
        history: 'full',
        pop,
        answerEnc,
        admission,
      });
    }),
  );
  return service.useMembership((store) =>
    store.submit(issued.text, { local: true }),
  );
};

test('membership survives reopen and device reset', async () => {
  const env = await identityEnvironment();
  const service = await serviceOf(env);
  const first = await service.api.identity();
  const lib = await build.addStore(await build.load());
  const { w } = await build.chain(lib);
  await admitDevice(service, lib, w.devices.b, ['relay']);
  const current = await service.api.membership();
  assert.equal(current.state, 'ready');
  assert.equal(current.devices.length, 2);
  const again = await serviceOf(env);
  assert.deepEqual(await again.api.membership(), current);
  const { items } = await env.storage.query({
    entity: 'membership-event',
    scope: 'local:membership:' + first.userId,
  });
  assert.equal(items.length, 1);
  await assert.rejects(env.storage.update(items[0].id, { text: 'other' }), {
    code: 'EIMMUTABLE',
  });
  await again.api.reset({ confirm: 'reset-identity' });
  assert.notEqual((await again.api.identity()).userId, first.userId);
  assert.equal(await env.storage.has(items[0].id), true);
});

test('membership checks ownership independently', async () => {
  const env = await identityEnvironment();
  assert.throws(() => env.membership('../unknown'), {
    code: 'membership/user',
  });
  const service = await serviceOf(env, {
    createMembership: () => {
      throw new Error('membership/unavailable');
    },
  });
  assert.equal((await service.api.ready()).state, 'ready');
  const status = await service.api.membership();
  assert.deepEqual(status, { state: 'error', code: 'membership/unavailable' });
});
