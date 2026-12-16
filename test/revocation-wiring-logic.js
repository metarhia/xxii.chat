'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/personal-build.js');

const { INTERACTIVE } = build;

const shareKeys = async (from, to) => {
  const { queue } = from.running.active();
  const mine = queue.list().filter((e) => e.recipient === to.entry.deviceId);
  const items = mine.map((item) => ({ seq: item.id, text: item.text }));
  await to.running.active().keys.accept(items);
  await queue.done(mine.map((item) => item.id));
};

const setup = async () => {
  const lib = await build.load();
  const alice = await build.createUser(lib, 'wired');
  await alice.admit('b', INTERACTIVE);
  await alice.admit('c', INTERACTIVE);
  const a = await build.createDevice(lib, alice, 'a');
  const b = await build.createDevice(lib, alice, 'b');
  const c = await build.createDevice(lib, alice, 'c');
  const rules = await import('../application/static/personal-rules.js');
  for (const device of [a, b, c]) {
    device.running = device.service({ validate: rules.validateRules });
    await device.running.start();
  }
  const ctx = { lib, alice, a, b, c };
  await shareKeys(a, b);
  await shareKeys(a, c);
  return ctx;
};

const note = (device, target) =>
  device.running.api.mutate({
    entity: 'hidden',
    target: `hidden:chats:${target}`,
    fields: { on: true, key: `chats:${target}`, kind: 'chats', id: target },
  });

const outboxOf = (device) =>
  device.running
    .active()
    .store.outbox.due(500)
    .map((entry) => entry.text);

const deliver = async (from, to, skip = 0) => {
  const texts = outboxOf(from).slice(skip);
  const items = texts.map((text, position) => ({ text, position }));
  const store = to.running.active().store;
  return store.receive(items, `from-${from.label}`);
};

const learnFrom = async (from, to) => {
  const { head } = await from.store.status();
  await to.store.submitChain(await from.store.historyTo(head));
};

const visible = async (device, target) => {
  const read = await device.running.api.query({
    target: `hidden:chats:${target}`,
  });
  return read.items[0].value !== null;
};

const revokeOn = async (ctx, label = 'b') => {
  const { lib, a } = ctx;
  const admin = lib.admin.createDeviceAdmin({
    identity: a.identity,
    targets: () => a.running.checkpointTargets(),
    onChanged: () => a.running.membershipChanged(),
  });
  const device = ctx[label].entry.deviceId;
  return admin.revoke({ deviceId: device, reason: 'lost' });
};

test('revoking certifies history and quarantines late records', async () => {
  const ctx = await setup();
  const { a, b, c } = ctx;
  await note(b, 'early');
  await deliver(b, a);
  await deliver(b, c);
  assert.equal(await visible(a, 'early'), true);
  assert.equal(await visible(c, 'early'), true);
  const done = await revokeOn(ctx);
  assert.equal(done.status, 'accepted');
  assert.ok(done.checkpoints >= 1);
  const sets = outboxOf(a).length;
  assert.ok(sets >= 1);
  await note(b, 'late');
  const results = await deliver(b, a, 1);
  assert.ok(results.some((r) => r.code === 'op/revoked'));
  await deliver(a, c);
  await learnFrom(a, c);
  await c.running.membershipChanged();
  const late = await deliver(b, c, 1);
  assert.ok(late.some((r) => r.code === 'op/revoked'));
  for (const device of [a, c]) {
    assert.equal(await visible(device, 'early'), true);
    assert.equal(await visible(device, 'late'), false);
    const held = device.running.active().store.held();
    assert.equal(held.length, 1);
    assert.equal(held[0].provenance.code, 'op/revoked');
    assert.equal(held[0].provenance.deviceId, b.entry.deviceId);
  }
});

test('an interrupted rebuild resumes without uncertain records', async () => {
  const ctx = await setup();
  const { a, b, c } = ctx;
  await note(a, 'own');
  await note(b, 'early');
  await deliver(b, c);
  await deliver(a, c);
  assert.equal(await visible(c, 'early'), true);
  assert.equal(await visible(c, 'own'), true);
  await revokeOn(ctx);
  await learnFrom(a, c);
  const { storage } = c;
  const { createScopeState } =
    await import('../application/static/protected-storage.js');
  const state = createScopeState(storage, ctx.alice.userId);
  const write = storage.set.bind(storage);
  storage.set = async (id, data, options) => {
    if (id.endsWith(',"log"]')) {
      const rebuilding = await state.read('rebuild');
      if (rebuilding) throw new Error('interrupted rebuild');
    }
    return write(id, data, options);
  };
  await assert.rejects(c.running.membershipChanged(), /interrupted rebuild/);
  assert.ok(await state.read('rebuild'));
  await assert.rejects(c.running.stop(), /interrupted rebuild/);
  storage.set = write;
  c.running = c.service();
  await c.running.start();
  assert.equal(await state.read('rebuild'), null);
  assert.equal(await visible(c, 'early'), false);
  assert.equal(await visible(c, 'own'), true);
  const store = c.running.active().store;
  assert.equal(store.held().length, 1);
  const page = await store.serve(0, 128);
  const texts = page.items.filter((text) => text !== '');
  assert.equal(
    texts.every((text) => !text.includes(b.entry.deviceId)),
    true,
  );
  assert.equal((await store.reconcile()).rebuilt, false);
});

test('leaf lists that arrive late release held records', async () => {
  const ctx = await setup();
  const { a, b, c } = ctx;
  await note(b, 'early');
  await deliver(b, a);
  await deliver(b, c);
  await revokeOn(ctx);
  await learnFrom(a, c);
  await c.running.membershipChanged();
  assert.equal(await visible(c, 'early'), false);
  assert.equal(c.running.active().store.held().length, 1);
  await deliver(a, c);
  await new Promise((resolve) => {
    setTimeout(resolve, 50);
  });
  await c.running.membershipChanged();
  assert.equal(await visible(c, 'early'), true);
  assert.equal(c.running.active().store.held().length, 0);
});

test('quarantine survives a restart and stays out of the replica', async () => {
  const ctx = await setup();
  const { a, b } = ctx;
  await revokeOn(ctx);
  await note(b, 'late');
  await deliver(b, a);
  assert.equal(a.running.active().store.held().length, 1);
  await a.running.stop();
  a.running = a.service();
  await a.running.start();
  assert.equal(a.running.active().store.held().length, 1);
  assert.equal(await visible(a, 'late'), false);
});

const lateOp = async (ctx, target = 'late') => {
  const { a, b } = ctx;
  await revokeOn(ctx);
  await note(b, target);
  await deliver(b, a, 0);
  const [held] = a.running.active().store.held();
  return held;
};

test('manual recovery creates a new operation with provenance', async () => {
  const ctx = await setup();
  const { a, c } = ctx;
  const held = await lateOp(ctx);
  const store = a.running.active().store;
  const seen = await store.inspect(held.id);
  assert.equal(seen.ok, true);
  assert.equal(seen.kind, 'put');
  assert.equal(seen.claimed.trusted, false);
  assert.equal(seen.origin.deviceId, ctx.b.entry.deviceId);
  assert.equal(await visible(a, 'late'), false);
  const blocked = await store.reapply(held.id, {});
  assert.equal(blocked.code, 'recovery/unconfirmed');
  const done = await store.reapply(held.id, { user: true });
  assert.equal(done.ok, true);
  assert.equal(await visible(a, 'late'), true);
  assert.equal(store.held().length, 0);
  const again = await store.reapply(held.id, { user: true });
  assert.equal(again.ok, true);
  await learnFrom(a, c);
  await deliver(a, c);
  await shareKeys(a, c);
  await c.running.active().store.retry('key');
  await c.running.membershipChanged();
  assert.equal(await visible(c, 'late'), true);
  const view = await c.running.api.query({ target: 'hidden:chats:late' });
  assert.equal(view.items[0].value.on, true);
});

test('recovery is admin only, confirmed, never for device state', async () => {
  const ctx = await setup();
  const { a, b, c } = ctx;
  await revokeOn(ctx);
  await learnFrom(a, c);
  await c.running.membershipChanged();
  const mark = {
    entity: 'read-marks',
    target: 'read-marks:chats:room',
    fields: { [`w-${b.entry.deviceId}`]: { t: 5, at: 5 } },
  };
  await b.running.api.mutate(mark);
  await note(b, 'gone');
  await b.running.api.mutate({
    entity: 'hidden',
    target: 'hidden:chats:erase',
    fields: { on: false, key: 'chats:erase', kind: 'chats', id: 'erase' },
  });
  await deliver(b, a);
  await deliver(b, c);
  const store = a.running.active().store;
  const byTarget = new Map();
  for (const meta of store.held()) {
    const seen = await store.inspect(meta.id);
    byTarget.set(seen.targets[0], { meta, seen });
  }
  const state = byTarget.get('read-marks:chats:room');
  assert.equal(state.seen.kind, 'device-state');
  const refused = await store.reapply(state.meta.id, { user: true });
  assert.equal(refused.code, 'recovery/device-state');
  const erase = byTarget.get('hidden:chats:erase');
  assert.equal(erase.seen.kind, 'delete');
  const plain = await store.reapply(erase.meta.id, { user: true });
  assert.equal(plain.code, 'recovery/destructive');
  const ok = await store.reapply(erase.meta.id, {
    user: true,
    destructive: true,
  });
  assert.equal(ok.ok, true);
  const other = c.running.active().store;
  const [first] = other.held();
  const denied = await other.reapply(first.id, { user: true });
  assert.equal(denied.code, 'recovery/admin-required');
  const gone = byTarget.get('hidden:chats:gone');
  await store.discard(gone.meta.id);
  const closed = await store.reapply(gone.meta.id, { user: true });
  assert.equal(closed.code, 'recovery/discarded');
  assert.equal(await visible(a, 'gone'), false);
});

test('the manager retires fields of revoked devices, nobody else', async () => {
  const ctx = await setup();
  const { a, b, c } = ctx;
  const target = 'read-marks:chats:room';
  const field = (device, at) => ({ [`w-${device.entry.deviceId}`]: at });
  await b.running.api.mutate({
    entity: 'read-marks',
    target,
    fields: field(b, { t: 5, at: 5 }),
  });
  await c.running.api.mutate({
    entity: 'read-marks',
    target,
    fields: field(c, { t: 9, at: 9 }),
  });
  await deliver(b, a);
  await deliver(c, a);
  await deliver(b, c);
  await revokeOn(ctx);
  await deliver(a, c);
  await learnFrom(a, c);
  await c.running.membershipChanged();
  const { createDeviceSettings } =
    await import('../application/static/device-settings-service.js');
  const settings = createDeviceSettings({
    identity: a.identity,
    personal: a.running,
  });
  const before = (await c.running.api.query({ target })).items[0].value;
  assert.equal(before[`w-${b.entry.deviceId}`].t, 5);
  const done = await settings.api.retire();
  assert.equal(done.retired, 1);
  const mark = (await a.running.api.query({ target })).items[0].value;
  assert.equal(mark[`w-${b.entry.deviceId}`] ?? null, null);
  assert.equal(mark[`w-${c.entry.deviceId}`].t, 9);
  await deliver(a, c);
  await shareKeys(a, c);
  await c.running.active().store.retry('key');
  const there = (await c.running.api.query({ target })).items[0].value;
  assert.equal(there[`w-${b.entry.deviceId}`] ?? null, null);
  const forged = c.running.api.mutate({
    entity: 'read-marks',
    target,
    fields: { [`w-${b.entry.deviceId}`]: null },
  });
  await assert.rejects(forged, { code: 'personal/invalid' });
});

test('revocation stops key distribution and rotates the epoch', async () => {
  const ctx = await setup();
  const { a, b, c } = ctx;
  const before = a.running.active().keys.state();
  await revokeOn(ctx);
  const after = a.running.active().keys.state();
  assert.ok(after.epoch > before.epoch);
  const queue = a.running.active().queue.list(1000);
  assert.equal(
    queue.some((item) => item.recipient === b.entry.deviceId),
    false,
  );
  assert.equal(
    queue.some((item) => item.recipient === c.entry.deviceId),
    true,
  );
  await learnFrom(a, c);
  await shareKeys(a, c);
  assert.equal(c.running.active().keys.state().epoch, after.epoch);
  assert.equal(b.running.active().keys.state().epoch, before.epoch);
});

test('a revoked device id is never admitted again', async () => {
  const ctx = await setup();
  const { lib, alice, a, b } = ctx;
  await revokeOn(ctx);
  const { state } = await a.store.status();
  const again = build.admitStep(
    lib,
    null,
    state,
    alice.devices.a,
    { ...alice.devices.b, label: 'again' },
    INTERACTIVE,
    'full',
    900,
  );
  await assert.rejects(again, { code: 'admit/known-device' });
  const { state: after } = await a.store.status();
  assert.equal(after.devices.has(b.entry.deviceId), false);
});

test('re-enrolment is a fresh admission with fresh keys only', async () => {
  const ctx = await setup();
  const { lib, alice, a, b, c } = ctx;
  await revokeOn(ctx);
  const { state } = await a.store.status();
  const fresh = await build.deviceOf(lib, 'wired-d', 'd', 'desktop');
  alice.devices.d = fresh;
  const step = await build.admitStep(
    lib,
    null,
    state,
    alice.devices.a,
    fresh,
    INTERACTIVE,
    'none',
    901,
  );
  await a.store.submit(step.text, { local: true });
  await a.running.membershipChanged();
  const d = await build.createDevice(lib, alice, 'd');
  await learnFrom(a, d);
  d.running = d.service();
  await d.running.start();
  await shareKeys(a, d);
  const mine = d.running.active().keys.state();
  const current = a.running.active().keys.state();
  assert.equal(mine.epoch, current.epoch);
  assert.equal(mine.keys, 1);
  assert.notEqual(fresh.deviceId, b.entry.deviceId);
  assert.equal(b.running.active().keys.state().epoch, 0);
  await note(d, 'again');
  await deliver(d, a);
  assert.equal(await visible(a, 'again'), true);
  await note(b, 'old');
  await deliver(b, a);
  assert.equal(await visible(a, 'old'), false);
  assert.equal(c.running.active().store.held().length, 0);
});
