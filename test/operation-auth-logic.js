'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/membership-build.js');

const STATIC = '../application/static/';

const codeOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

const setup = async () => {
  const lib = await build.addStore(await build.load());
  lib.operation = await import(STATIC + 'operation-auth.js');
  const chain = await build.chain(lib);
  const backend = lib.store.createMemoryBackend();
  await lib.store.initStore({ backend, genesis: chain.w.genesis.text });
  const store = await lib.store.openStore({ backend });
  for (const text of chain.events) await store.submit(text);
  const replay = await lib.membership.replay(
    chain.w.genesis.text,
    chain.events,
  );
  return { lib, store, ids: replay.ids, ...chain };
};

const operationOf = (ctx, device, head, extra = {}) => {
  const { userId } = ctx.w.genesis;
  const body = {
    v: 1,
    scope: 'personal/' + userId,
    userId,
    deviceId: device.deviceId,
    membershipHead: head,
    opId: 'AAAAAAAAAAAAAAAAAAAAAA',
    ...extra,
  };
  return body;
};

const signed = async (ctx, device, body) =>
  ctx.lib.operation.signOperation(device.keys.signPrivate, body);

const verify = (ctx, device, body, signature, extra = {}) =>
  ctx.lib.operation.verifyOperation({
    store: ctx.store,
    body,
    signature,
    deviceId: device.deviceId,
    head: body.membershipHead,
    ...extra,
  });

test('an operation verifies by the author device key at a head', async () => {
  const ctx = await setup();
  const { b } = ctx.w.devices;
  const head = ctx.state.head;
  const body = operationOf(ctx, b, head);
  const signature = await signed(ctx, b, body);
  const result = await verify(ctx, b, body, signature);
  assert.equal(result.deviceId, b.deviceId);
  assert.equal(result.userId, ctx.w.genesis.userId);
  assert.equal(result.stale, false);
  assert.equal(result.revokedAfter, false);
  assert.equal(result.conflict, null);
  const scope = { class: 'personal', userId: ctx.w.genesis.userId };
  const checked = await verify(ctx, b, body, signature, {
    capability: 'write-personal',
    scope,
  });
  assert.equal(checked.perms.includes('write-personal'), true);
});

test('a forwarding relay cannot impersonate the author', async () => {
  const ctx = await setup();
  const { a, b } = ctx.w.devices;
  const head = ctx.state.head;
  const body = operationOf(ctx, b, head);
  const signature = await signed(ctx, b, body);
  const forwarded = await verify(ctx, b, body, signature);
  assert.equal(forwarded.deviceId, b.deviceId);
  const claimed = await verify(ctx, a, body, signature).catch((e) => e);
  assert.equal(claimed.code, 'operation/device');
  const rewritten = { ...body, deviceId: a.deviceId };
  const reply = await codeOf(verify(ctx, a, rewritten, signature));
  assert.equal(reply, 'operation/signature');
  const resigned = await signed(ctx, a, rewritten);
  assert.equal(
    (await verify(ctx, a, rewritten, resigned)).deviceId,
    a.deviceId,
  );
});

test('tampered and cross-user operations are refused', async () => {
  const ctx = await setup();
  const { b } = ctx.w.devices;
  const head = ctx.state.head;
  const body = operationOf(ctx, b, head);
  const signature = await signed(ctx, b, body);
  const changed = { ...body, opId: 'BBBBBBBBBBBBBBBBBBBBBB' };
  assert.equal(
    await codeOf(verify(ctx, b, changed, signature)),
    'operation/signature',
  );
  const user = { ...body, userId: 'f'.repeat(64) };
  const asUser = await signed(ctx, b, user);
  assert.equal(await codeOf(verify(ctx, b, user, asUser)), 'operation/user');
  const other = await ctx.lib.operation.signOperation(
    b.keys.signPrivate,
    body,
    'envelope',
  );
  assert.equal(
    await codeOf(verify(ctx, b, body, other)),
    'operation/signature',
  );
  const options = { purpose: 'event' };
  assert.equal(
    await codeOf(verify(ctx, b, body, signature, options)),
    'operation/purpose',
  );
  const odd = { ...body, membershipHead: ctx.ids[0] };
  const unsigned = await signed(ctx, b, odd);
  const mismatch = { head };
  assert.equal(
    await codeOf(verify(ctx, b, odd, unsigned, mismatch)),
    'operation/head',
  );
  assert.equal(await codeOf(verify(ctx, b, body, 'zz')), 'operation/signature');
  assert.equal(await codeOf(verify(ctx, b, [], signature)), 'operation/shape');
});

test('heads must be known and on the canonical branch', async () => {
  const ctx = await setup();
  const { b } = ctx.w.devices;
  const bogus = 'cd'.repeat(32);
  const body = operationOf(ctx, b, bogus);
  const signature = await signed(ctx, b, body);
  assert.equal(
    await codeOf(verify(ctx, b, body, signature)),
    'operation/unknown-head',
  );
  const early = ctx.ids[0];
  const old = operationOf(ctx, b, early);
  const result = await verify(ctx, b, old, await signed(ctx, b, old));
  assert.equal(result.stale, true);
  assert.equal(result.currentHead, ctx.state.head);
});

test('a device must be a member at the referenced head', async () => {
  const ctx = await setup();
  const { c } = ctx.w.devices;
  const first = operationOf(ctx, c, ctx.ids[0]);
  const before = await signed(ctx, c, first);
  assert.equal(
    await codeOf(verify(ctx, c, first, before)),
    'operation/inactive',
  );
  const last = operationOf(ctx, ctx.w.devices.n, ctx.state.head);
  const unknown = await signed(ctx, ctx.w.devices.n, last);
  assert.equal(
    await codeOf(verify(ctx, ctx.w.devices.n, last, unknown)),
    'operation/inactive',
  );
});

test('a later revoked device needs an explicit allowance', async () => {
  const ctx = await setup();
  const { c } = ctx.w.devices;
  const head = ctx.ids[2];
  const body = operationOf(ctx, c, head);
  const signature = await signed(ctx, c, body);
  assert.equal(
    await codeOf(verify(ctx, c, body, signature)),
    'operation/revoked',
  );
  const result = await verify(ctx, c, body, signature, { allowRevoked: true });
  assert.equal(result.revokedAfter, true);
  assert.equal(result.stale, true);
});

test('permissions are taken from the membership at the head', async () => {
  const ctx = await setup();
  const { b, c } = ctx.w.devices;
  const userId = ctx.w.genesis.userId;
  const scope = {
    class: 'direct',
    conversation: userId + '_' + 'f'.repeat(64),
  };
  const early = operationOf(ctx, b, ctx.ids[0]);
  const proof = await signed(ctx, b, early);
  const direct = { capability: 'read-direct', scope };
  const allowed = await verify(ctx, b, early, proof, direct);
  assert.equal(allowed.perms.includes('read-direct'), true);
  const late = operationOf(ctx, b, ctx.state.head);
  const reduced = await signed(ctx, b, late);
  assert.equal(
    await codeOf(verify(ctx, b, late, reduced, direct)),
    'operation/denied',
  );
  const foreign = { class: 'personal', userId: 'e'.repeat(64) };
  const other = { capability: 'write-personal', scope: foreign };
  assert.equal(
    await codeOf(verify(ctx, b, late, reduced, other)),
    'operation/denied',
  );
  const storage = operationOf(ctx, c, ctx.ids[1]);
  const stored = await signed(ctx, c, storage);
  const relay = { capability: 'store-ciphertext', allowRevoked: true };
  assert.equal(
    (await verify(ctx, c, storage, stored, relay)).deviceId,
    c.deviceId,
  );
  const nothing = { capability: 'write-personal', allowRevoked: true };
  assert.equal(
    await codeOf(verify(ctx, c, storage, stored, nothing)),
    'operation/denied',
  );
});
