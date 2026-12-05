'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/personal-build.js');

const { INTERACTIVE } = build;

const codeOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

const setup = async () => {
  const lib = await build.load();
  const alice = await build.createUser(lib, 'alice');
  await alice.admit('b', INTERACTIVE);
  await alice.admit('s', ['store-ciphertext'], 'none', 'server');
  const a = await build.createDevice(lib, alice, 'a');
  const b = await build.createDevice(lib, alice, 'b');
  const s = await build.createDevice(lib, alice, 's');
  return { lib, alice, a, b, s };
};

const shareKeys = async (from, to) => {
  const { queue } = from.running.active();
  const mine = queue.list().filter((e) => e.recipient === to.entry.deviceId);
  const items = mine.map((item) => ({ seq: item.id, text: item.text }));
  const results = await to.running.active().keys.accept(items);
  await queue.done(mine.map((item) => item.id));
  return results;
};

const textsOf = (device) =>
  device.running
    .active()
    .store.outbox.due(100)
    .map((e) => e.text);

const boot = async (device) => {
  device.running = device.service();
  await device.running.start();
  return device.running;
};

test('no protected scope opens without personal read access', async () => {
  const { s } = await setup();
  const service = s.service();
  await service.start();
  const state = await service.api.state();
  assert.equal(state.state, 'no-access');
  assert.deepEqual(
    (await s.storage.query({ entity: 'scope-state' })).items,
    [],
  );
  assert.equal(s.locks.requests.length, 0);
});

test('a mutation needs a key and a valid domain operation', async () => {
  const ctx = await setup();
  await boot(ctx.a);
  const service = await boot(ctx.b);
  assert.equal((await service.api.state()).state, 'ready');
  const mutation = { entity: 'note', target: 'n1', fields: { text: 'hi' } };
  assert.equal(await codeOf(service.api.mutate(mutation)), 'personal/no-key');
  await shareKeys(ctx.a, ctx.b);
  const bad = { entity: 'Bad Entity', target: 'n1', fields: { text: 'x' } };
  assert.equal(await codeOf(service.api.mutate(bad)), 'personal/invalid');
  const shapes = [
    { entity: 'note', target: '', fields: { a: 1 } },
    { entity: 'note', target: 'n1', fields: [] },
    { entity: 'note', target: 'n1', fields: {} },
    { entity: 'note', target: 'n1', fields: { a: undefined } },
    null,
  ];
  for (const shape of shapes) {
    const code = await codeOf(service.api.mutate(shape));
    assert.match(code, /^personal\/(shape|empty)$/);
  }
  const { scope, deviceId } = await service.api.state();
  const expected = { scope, deviceId };
  const stale = { scope, deviceId: ctx.a.entry.deviceId };
  await assert.rejects(service.api.mutate({ ...mutation, expected: stale }), {
    code: 'personal/changed',
  });
  await assert.rejects(service.api.query({ expected: stale }), {
    code: 'personal/changed',
  });
  const done = await service.api.mutate({ ...mutation, expected });
  assert.equal(done.state, 'committed');
  const read = await service.api.query({ target: 'n1', expected });
  assert.deepEqual(read.items, [{ id: 'n1', value: { text: 'hi' } }]);
  const list = await service.api.query({ entity: 'note' });
  assert.equal(list.items.length, 1);
  const names = ctx.b.events.map((event) => event.name);
  assert.ok(names.includes('personal/changed'));
  const state = await service.api.state();
  assert.equal(state.outbox.committed, 1);
  assert.equal(state.applied, 1);
});

test('a restart keeps the protected records, outbox and counter', async () => {
  const ctx = await setup();
  const first = await boot(ctx.a);
  const one = await first.api.mutate({
    entity: 'note',
    target: 'n1',
    fields: { text: 'one' },
  });
  await first.stop();
  const second = await boot(ctx.a);
  const read = await second.api.query({ target: 'n1' });
  assert.equal(read.items[0].value.text, 'one');
  const two = await second.api.mutate({
    entity: 'note',
    target: 'n2',
    fields: { text: 'two' },
  });
  assert.ok(two.ctr > one.ctr);
  assert.ok(two.ctr > 64);
  const state = await second.api.state();
  assert.equal(state.outbox.committed, 2);
  assert.equal(state.applied, 2);
  await second.stop();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ctx.a.locks.held, 0);
});

test('the next commit retries a failed journal write', async () => {
  const { a } = await setup();
  const service = await boot(a);
  const { store } = service.active();
  const { storage } = a;
  const write = storage.set.bind(storage);
  let armed = true;
  storage.set = (id, data, options) => {
    if (
      armed &&
      options.entity === 'scope-state' &&
      data.externalId === 'journal'
    ) {
      armed = false;
      throw new Error('crash');
    }
    return write(id, data, options);
  };
  const mutate = (target) =>
    service.api.mutate({ entity: 'note', target, fields: { text: target } });
  await assert.rejects(mutate('first'), { message: 'crash' });
  assert.equal(store.journal().count, 0);
  await mutate('second');
  const { items } = await store.serve(0, 10);
  assert.equal(items.length, 2);
  assert.deepEqual(items, textsOf(a));
  await service.stop();
  const restarted = await boot(a);
  assert.deepEqual((await restarted.active().store.serve(0, 10)).items, items);
  await restarted.stop();
});

test('pending local operations restore a lost projection', async () => {
  const ctx = await setup();
  const first = await boot(ctx.a);
  await first.api.mutate({
    entity: 'note',
    target: 'n1',
    fields: { text: 'one' },
  });
  await first.stop();
  const { storage } = ctx.a;
  const { productId } = await import('../application/static/storage-schema.js');
  const { createScopeState } =
    await import('../application/static/protected-storage.js');
  const { userId } = ctx.alice;
  const scope = ctx.lib.scopes.personalScope(userId);
  const namespace = await ctx.lib.protectedRecords.protectedNamespace(
    userId,
    scope,
  );
  const id = await productId('note', namespace, 'n1');
  await storage.evict(id, { entity: 'note', scope: namespace });
  await createScopeState(storage, userId).drop('log');
  const second = await boot(ctx.a);
  const read = await second.api.query({ target: 'n1' });
  assert.equal(read.items[0].value.text, 'one');
  assert.equal((await second.api.state()).applied, 1);
});

test('two devices converge through sealed operations only', async () => {
  const ctx = await setup();
  const { a, b } = ctx;
  await boot(a);
  await boot(b);
  await shareKeys(a, b);
  await a.running.api.mutate({
    entity: 'note',
    target: 'n1',
    fields: { text: 'from a', mark: 1 },
  });
  await b.running.api.mutate({
    entity: 'note',
    target: 'n2',
    fields: { text: 'from b' },
  });
  const forB = textsOf(a);
  const forA = textsOf(b);
  const storeA = a.running.active().store;
  const storeB = b.running.active().store;
  const asItems = (texts) =>
    texts.map((text, position) => ({ text, position: position + 10 }));
  await storeB.receive(asItems(forB));
  await storeA.receive(asItems([...forA, ...forA]));
  const view = async (device) =>
    (await device.running.api.query({ entity: 'note' })).items
      .map((item) => [item.id, item.value.text])
      .sort();
  assert.deepEqual(await view(a), await view(b));
  assert.equal((await view(a)).length, 2);
  const again = await storeA.receive(asItems(forA));
  assert.ok(again.every((result) => result.duplicate === true));
});

test('tampered and storage-only operations never materialize', async () => {
  const ctx = await setup();
  const { lib, a, b, s } = ctx;
  await boot(a);
  await boot(b);
  await shareKeys(a, b);
  await a.running.api.mutate({
    entity: 'note',
    target: 'n1',
    fields: { text: 'secret' },
  });
  const [text] = textsOf(a);
  const storeB = b.running.active().store;
  const record = JSON.parse(text);
  const byte = record.ct[0] === 'A' ? 'B' : 'A';
  const flipped = JSON.stringify({ ...record, ct: byte + record.ct.slice(1) });
  const results = await storeB.receive([
    { text: flipped, position: 0 },
    { text: 'not json', position: 1 },
  ]);
  assert.ok(results.every((result) => result.status === 'rejected'));
  const seen = await b.running.api.query({ target: 'n1' });
  assert.equal(seen.items[0].value, null);
  const empty = lib.keyring.createKeyring();
  const storage = await lib.operations.openOperation({
    text,
    resolve: async () => s.store,
    keyring: empty,
    validate: () => true,
    local: { userId: ctx.alice.userId, deviceId: s.entry.deviceId },
  });
  assert.equal(storage.ok, false);
  assert.equal(storage.code, 'op/no-access');
  assert.equal(JSON.stringify(record).includes('secret'), false);
});

test('an operation of a device revoked later is held back', async () => {
  const ctx = await setup();
  const { alice, a, b } = ctx;
  await boot(a);
  await boot(b);
  await shareKeys(a, b);
  await alice.revoke('b');
  await build.learn(ctx.lib, a);
  await b.running.api.mutate({
    entity: 'note',
    target: 'late',
    fields: { text: 'stale head' },
  });
  const storeA = a.running.active().store;
  const items = textsOf(b).map((text, position) => ({ text, position }));
  const [result] = await storeA.receive(items);
  assert.equal(result.status, 'quarantined');
  assert.equal(result.code, 'op/revoked');
  const late = await a.running.api.query({ target: 'late' });
  assert.equal(late.items[0].value, null);
  await build.learn(ctx.lib, b);
  const refused = b.running.api.mutate({
    entity: 'note',
    target: 'later',
    fields: { text: 'now' },
  });
  assert.equal(await codeOf(refused), 'personal/not-member');
});

const readyPair = async (more = {}) => {
  const ctx = await setup();
  const { a, b } = ctx;
  a.running = a.service(more);
  await a.running.start();
  b.running = b.service(more);
  await b.running.start();
  await shareKeys(a, b);
  return ctx;
};

test('the registry validator is the default', async () => {
  const { b } = await readyPair({ validate: undefined });
  const fields = { on: true, key: 'k', kind: 'chats', id: 'room' };
  const unknown = { entity: 'note', target: 'note:n', fields: { text: 'x' } };
  assert.equal(await codeOf(b.running.api.mutate(unknown)), 'personal/invalid');
  const target = { entity: 'hidden', target: 'other:k', fields };
  assert.equal(await codeOf(b.running.api.mutate(target)), 'personal/invalid');
  const field = { entity: 'hidden', target: 'hidden:k', fields: { x: 1 } };
  assert.equal(await codeOf(b.running.api.mutate(field)), 'personal/invalid');
  const good = { entity: 'hidden', target: 'hidden:chats:room', fields };
  assert.equal((await b.running.api.mutate(good)).state, 'committed');
});

test('a query pages through a category with a cursor', async () => {
  const { b } = await readyPair();
  for (let i = 0; i < 7; i++) {
    const target = `n${i}`;
    await b.running.api.mutate({ entity: 'note', target, fields: { i } });
  }
  const seen = [];
  let after;
  let pages = 0;
  for (;;) {
    const page = await b.running.api.query({ entity: 'note', limit: 3, after });
    seen.push(...page.items.map((item) => item.id));
    pages++;
    if (page.next === null) break;
    assert.equal(page.items.length, 3);
    after = page.next;
  }
  assert.equal(pages, 3);
  assert.deepEqual(seen, ['n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6']);
  const bad = b.running.api.query({ entity: 'note', after: 1 });
  assert.equal(await codeOf(bad), 'personal/cursor');
  const all = await b.running.api.query({ entity: 'note', limit: 100 });
  assert.equal(all.items.length, 7);
  assert.equal(all.next, null);
});

test('a batch is checked as a whole before any operation commits', async () => {
  const { b } = await readyPair({ validate: undefined });
  const fields = { on: true, key: 'a', kind: 'chats', id: 'a' };
  const good = { entity: 'hidden', target: 'hidden:chats:a', fields };
  const bad = { entity: 'hidden', target: 'hidden:chats:b', fields: { x: 1 } };
  const refused = b.running.api.mutate({ batch: [good, bad] });
  assert.equal(await codeOf(refused), 'personal/invalid');
  const none = await b.running.api.query({ entity: 'hidden' });
  assert.equal(none.items.length, 0);
  const empty = b.running.api.mutate({ batch: [] });
  assert.equal(await codeOf(empty), 'personal/shape');
  const other = { ...good, target: 'hidden:chats:c' };
  const done = await b.running.api.mutate({ batch: [good, other] });
  assert.equal(done.length, 2);
  const list = await b.running.api.query({ entity: 'hidden' });
  assert.equal(list.items.length, 2);
  const names = b.events.filter((e) => e.name === 'personal/changed');
  assert.ok(names.length >= 2);
});
