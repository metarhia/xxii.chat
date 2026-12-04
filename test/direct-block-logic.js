'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const hubKit = require('./fixtures/multi-device/direct-hub.js');

const { until } = hubKit.fakes;

const codeOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

const talk = async (ctx) => {
  for (const tag of ['a', 'b', 'x', 'c']) await ctx.boot(tag);
  const { a, x } = ctx.devices;
  await a.running.api.request({ peer: ctx.bob.userId });
  await until(async () => {
    const list = await x.running.api.list();
    return list.some((item) => item.state === 'incoming');
  });
  await x.running.api.accept({ peer: ctx.alice.userId });
  const ok = await until(async () => {
    for (const tag of ['a', 'b', 'x', 'c']) {
      const [item] = await ctx.devices[tag].running.api.list();
      if (item?.state !== 'open' || item.keys < 2) return false;
    }
    return true;
  });
  assert.ok(ok);
};

const post = (device, peer, id) =>
  device.running.api.post({
    peer,
    id,
    fields: {
      chat: 'c',
      author: device.user.userId,
      content: id,
      timestamp: 1,
    },
  });

const idsOf = async (device, peer) => {
  const { items } = await device.running.api.query({ peer, entity: 'message' });
  return items.map((item) => item.id).sort();
};

const has = (device, peer, id) =>
  until(async () => (await idsOf(device, peer)).includes(id));

const settled = async () => {
  await new Promise((resolve) => setTimeout(resolve, 600));
};

test('a block stops the new records of the peer and hides them', async () => {
  const ctx = await hubKit.setup();
  await talk(ctx);
  const { a, b, x, c } = ctx.devices;
  const bob = ctx.bob.userId;
  const alice = ctx.alice.userId;
  await post(a, bob, 'before');
  assert.ok(await has(x, alice, 'before'));
  const view = await x.running.api.block({ peer: alice });
  assert.equal(view.blocked, true);
  await c.running.api.block({ peer: alice });
  assert.equal((await x.running.api.list())[0].blocked, true);
  await post(a, bob, 'while-blocked');
  await settled();
  assert.equal((await idsOf(x, alice)).includes('while-blocked'), false);
  assert.equal((await idsOf(c, alice)).includes('while-blocked'), false);
  assert.ok((await idsOf(x, alice)).includes('before'));
  await post(x, alice, 'from-blocker');
  await settled();
  assert.equal((await idsOf(a, bob)).includes('from-blocker'), false);
  assert.equal((await idsOf(b, bob)).includes('from-blocker'), false);
  assert.ok((await idsOf(x, alice)).includes('from-blocker'));
});

test('an unblock rotates again and hides the blocked period', async () => {
  const ctx = await hubKit.setup();
  await talk(ctx);
  const { a, x } = ctx.devices;
  const bob = ctx.bob.userId;
  const alice = ctx.alice.userId;
  await x.running.api.block({ peer: alice });
  await post(x, alice, 'during');
  await settled();
  await x.running.api.unblock({ peer: alice });
  assert.equal((await x.running.api.list())[0].blocked, false);
  await post(x, alice, 'after');
  await post(a, bob, 'again');
  assert.ok(await has(a, bob, 'after'));
  assert.ok(await has(x, alice, 'again'));
  assert.equal((await idsOf(a, bob)).includes('during'), false);
  assert.equal((await idsOf(x, alice)).includes('while-blocked'), false);
});

test('a shared block list blocks every device of the user', async () => {
  const blocked = new Set();
  const ctx = await hubKit.setup({ isBlocked: (id) => blocked.has(id) });
  await talk(ctx);
  const { a, x, c } = ctx.devices;
  const bob = ctx.bob.userId;
  const alice = ctx.alice.userId;
  blocked.add(alice);
  await x.running.blocksChanged();
  await c.running.blocksChanged();
  assert.equal((await c.running.api.list())[0].blocked, true);
  await post(x, alice, 'secret-after-block');
  await post(c, alice, 'from-other-device');
  await settled();
  assert.equal((await idsOf(a, bob)).includes('secret-after-block'), false);
  assert.equal((await idsOf(a, bob)).includes('from-other-device'), false);
  blocked.delete(alice);
  await x.running.blocksChanged();
  assert.equal((await x.running.api.list())[0].blocked, false);
});

test('only an open conversation can be blocked', async () => {
  const ctx = await hubKit.setup();
  await ctx.boot('a');
  const { a } = ctx.devices;
  const bob = ctx.bob.userId;
  assert.equal(
    await codeOf(a.running.api.block({ peer: bob })),
    'direct/unknown',
  );
  await a.running.api.request({ peer: bob });
  assert.equal(
    await codeOf(a.running.api.block({ peer: bob })),
    'direct/state',
  );
});

test('a user cannot forge or take over the records of the peer', async () => {
  const ctx = await hubKit.setup();
  await talk(ctx);
  const { a, x } = ctx.devices;
  const bob = ctx.bob.userId;
  const alice = ctx.alice.userId;
  await post(a, bob, 'm1');
  assert.ok(await has(x, alice, 'm1'));
  const forged = await codeOf(
    a.running.api.post({
      peer: bob,
      id: 'm2',
      fields: { chat: 'c', author: bob, content: 'x', timestamp: 1 },
    }),
  );
  assert.equal(forged, 'personal/invalid');
  const takeover = await codeOf(
    x.running.api.edit({ peer: alice, id: 'm1', fields: { content: 'mine' } }),
  );
  assert.equal(takeover, 'personal/invalid');
  const pinned = await x.running.api.edit({
    peer: alice,
    id: 'm1',
    fields: { pinned: true },
  });
  assert.equal(pinned.state, 'committed');
  const moved = await codeOf(
    a.running.api.edit({ peer: bob, id: 'm1', fields: { chat: 'other' } }),
  );
  assert.equal(moved, 'personal/invalid');
  const own = await a.running.api.edit({
    peer: bob,
    id: 'm1',
    fields: { content: 'edited', edited: 2 },
  });
  assert.equal(own.state, 'committed');
});
