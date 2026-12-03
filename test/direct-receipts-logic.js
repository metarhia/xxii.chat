'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const hubKit = require('./fixtures/multi-device/direct-hub.js');

const STATIC = '../application/static/';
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

const states = async (device, peer, opIds) =>
  device.running.api.delivery({ peer, opIds });

const sessionOf = (device) =>
  device.running.active().sessions.values().next().value;

const recordOf = async (device, target) => {
  const replica = await device.replicas.values().next().value;
  return replica.get(target);
};

const allAre = (device, peer, opIds, wanted) =>
  until(async () => {
    const found = await states(device, peer, opIds);
    return opIds.every((opId) => found[opId] === wanted);
  }, 12000);

const receiptsOf = async (device, peer, kind) => {
  const session = sessionOf(device);
  const { readOperation } = await import(STATIC + 'protected-operation.js');
  const page = await session.store.serve(0, 4096);
  void peer;
  return page.items
    .map((text) => readOperation(text).header)
    .filter(
      (header) =>
        header.type === kind && header.deviceId === device.entry.deviceId,
    ).length;
};

test('a burst is delivered and read with one watermark per chain', async () => {
  const ctx = await hubKit.setup();
  await talk(ctx);
  const { a, x, b, c } = ctx.devices;
  const bob = ctx.bob.userId;
  const alice = ctx.alice.userId;
  x.transport.online = false;
  c.transport.online = false;
  const ops = [];
  for (let i = 0; i < 12; i++) ops.push((await post(a, bob, `m${i}`)).opId);
  x.transport.online = true;
  await x.running.reconnected();
  assert.ok(await allAre(a, bob, ops, 'delivered'));
  const count = () => receiptsOf(x, alice, 'receipt');
  await until(async () => {
    const found = await count();
    return found >= 1;
  });
  const sent = await receiptsOf(x, alice, 'receipt');
  assert.ok(sent >= 1 && sent < 12, `receipts ${sent}`);
  assert.ok(await allAre(b, bob, [ops[0]], 'delivered'));
  await x.running.api.read({ peer: alice, opIds: ops.slice(0, 8) });
  assert.ok(await allAre(a, bob, ops.slice(0, 8), 'read'));
  const rest = await states(a, bob, ops.slice(8));
  assert.deepEqual(new Set(Object.values(rest)), new Set(['delivered']));
  await until(async () => {
    const found = await count();
    return found > sent;
  });
  const total = await receiptsOf(x, alice, 'receipt');
  assert.ok(total <= sent + 2, `read adds one receipt, got ${total - sent}`);
  const field = `d-${x.entry.deviceId}`;
  const target = `wm:${a.entry.deviceId}`;
  const covered = await until(
    async () => (await recordOf(a, target))?.[field] >= 12,
    12000,
  );
  assert.ok(
    covered,
    JSON.stringify({
      published: (await recordOf(a, target))?.[field],
      local: (await recordOf(x, target))?.[field],
    }),
  );
});

test('delivery advances for messages arriving during a flush', async () => {
  const ctx = await hubKit.setup();
  await talk(ctx);
  const { a, x } = ctx.devices;
  const bob = ctx.bob.userId;
  const { store } = sessionOf(x);
  const target = `wm:${a.entry.deviceId}`;
  const field = `d-${x.entry.deviceId}`;
  const release = Promise.withResolvers();
  const commit = store.commit;
  let firstMark;
  store.commit = async (input, type) => {
    if (
      type === 'receipt' &&
      input.target === target &&
      firstMark === undefined
    ) {
      firstMark = input.fields[field];
      await release.promise;
    }
    return commit(input, type);
  };
  let second;
  try {
    const first = await post(a, bob, 'before-flush');
    assert.ok(await until(() => firstMark !== undefined));
    assert.equal(firstMark, first.ctr);
    second = await post(a, bob, 'during-flush');
    assert.ok(
      await until(async () => {
        const row = await recordOf(x, 'during-flush');
        return row?.op === second.opId;
      }, 12000),
    );
  } finally {
    release.resolve();
    store.commit = commit;
  }
  assert.ok(
    await until(async () => {
      const row = await recordOf(a, target);
      return row?.[field] >= second.ctr;
    }, 12000),
  );
});

test('reading keeps a concurrent delivery watermark', async () => {
  const ctx = await hubKit.setup();
  await talk(ctx);
  const { a, x } = ctx.devices;
  const bob = ctx.bob.userId;
  const alice = ctx.alice.userId;
  x.transport.online = false;
  const first = await post(a, bob, 'first');
  const second = await post(a, bob, 'second');
  const { store } = sessionOf(x);
  const target = `wm:${a.entry.deviceId}`;
  const delivered = `d-${x.entry.deviceId}`;
  const read = `r-${x.entry.deviceId}`;
  const commit = store.commit;
  const release = Promise.withResolvers();
  const committed = Promise.withResolvers();
  let delivering = false;
  store.commit = async (input, type) => {
    if (type !== 'receipt' || input.target !== target) {
      return commit(input, type);
    }
    if (Object.hasOwn(input.fields, read)) {
      await committed.promise;
    } else if (input.fields[delivered] === second.ctr) {
      delivering = true;
      await release.promise;
      try {
        return await commit(input, type);
      } finally {
        committed.resolve();
      }
    }
    return commit(input, type);
  };
  let marking;
  try {
    x.transport.online = true;
    await x.running.reconnected();
    assert.ok(await until(() => delivering, 12000));
    marking = x.running.api.read({ peer: alice, opIds: [first.opId] });
    await hubKit.fakes.settle();
  } finally {
    release.resolve();
    store.commit = commit;
    await marking;
  }
  const record = await recordOf(x, target);
  assert.equal(record?.[read], first.ctr);
  assert.equal(record?.[delivered], second.ctr);
});

test('a device of the author cannot confirm delivery to itself', async () => {
  const ctx = await hubKit.setup();
  await talk(ctx);
  const { a, b, x, c } = ctx.devices;
  const bob = ctx.bob.userId;
  x.transport.online = false;
  c.transport.online = false;
  const sent = await post(a, bob, 'm1');
  const session = sessionOf(b);
  await until(async () => session.store.find(new Set([sent.opId])).size === 1);
  const fields = { [`d-${b.entry.deviceId}`]: 1000 };
  const target = `wm:${a.entry.deviceId}`;
  const entity = 'receipt';
  await session.store.commit({ entity, target, fields }, 'receipt');
  await session.sync.kick();
  const found = await until(async () => {
    const state = (await states(a, bob, [sent.opId]))[sent.opId];
    const record = await recordOf(a, target);
    return record !== null && state;
  }, 12000);
  assert.ok(found);
  assert.notEqual((await states(a, bob, [sent.opId]))[sent.opId], 'delivered');
  assert.notEqual((await states(a, bob, [sent.opId]))[sent.opId], 'read');
});

test('a watermark may only name its signing device', async () => {
  const ctx = await hubKit.setup();
  await talk(ctx);
  const { a, b, x } = ctx.devices;
  const session = sessionOf(x);
  const bad = (target, fields) =>
    codeOf(
      session.store.commit({ entity: 'receipt', target, fields }, 'receipt'),
    );
  const chain = `wm:${a.entry.deviceId}`;
  assert.equal(
    await bad(chain, { [`d-${b.entry.deviceId}`]: 1 }),
    'personal/invalid',
  );
  assert.equal(
    await bad(chain, { [`d-${x.entry.deviceId}`]: 0 }),
    'personal/invalid',
  );
  assert.equal(
    await bad(chain, { [`d-${x.entry.deviceId}`]: true }),
    'personal/invalid',
  );
  assert.equal(
    await bad(`wm:${x.entry.deviceId}`, { [`d-${x.entry.deviceId}`]: 1 }),
    'personal/invalid',
  );
  assert.equal(
    await bad('wm:short', { [`d-${x.entry.deviceId}`]: 1 }),
    'personal/invalid',
  );
  const direct = await codeOf(
    x.running.api.mutate({
      peer: ctx.alice.userId,
      entity: 'receipt',
      target: chain,
      fields: { [`d-${x.entry.deviceId}`]: 1 },
    }),
  );
  assert.equal(direct, 'direct/reserved');
  assert.equal(await bad(chain, { [`d-${x.entry.deviceId}`]: 1 }), '');
});

test('watermarks track gaps and persist across restarts', async () => {
  const lib = await import(STATIC + 'direct-watermarks.js');
  const marks = lib.createWatermarks();
  assert.equal(marks.mark('d1'), 0);
  marks.note('d1', 5);
  assert.equal(marks.mark('d1'), 5);
  marks.note('d1', 8);
  assert.equal(marks.mark('d1'), 5);
  assert.equal(marks.holes('d1'), true);
  marks.note('d1', 7);
  assert.equal(marks.mark('d1'), 5);
  marks.note('d1', 6);
  assert.equal(marks.mark('d1'), 8);
  assert.equal(marks.holes('d1'), false);
  assert.equal(marks.note('d1', 3), false);
  marks.note('d2', 10);
  marks.note('d2', 12);
  const again = lib.createWatermarks(
    JSON.parse(JSON.stringify(marks.export())),
  );
  assert.equal(again.mark('d2'), 10);
  again.note('d2', 11);
  assert.equal(again.mark('d2'), 12);
  const hostile = lib.createWatermarks({
    x: { high: -1, holes: [] },
    y: { high: 4, holes: [9] },
    z: { high: 'a' },
  });
  assert.deepEqual(hostile.devices(), []);
  const far = lib.createWatermarks();
  far.note('d', 1);
  far.note('d', 1 + lib.MAX_HOLES * 4);
  assert.equal(far.mark('d'), 1 + lib.MAX_HOLES * 4);
  assert.equal(lib.covers({ 'd-1': 7, 'r-1': 'x' }, ['d-1', 'r-1'], 7), true);
  assert.equal(lib.covers({ 'd-1': 7 }, ['d-1'], 8), false);
});
