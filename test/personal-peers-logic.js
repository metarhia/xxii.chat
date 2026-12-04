'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/personal-build.js');
const kit = require('./fixtures/multi-device/peers-kit.js');

const { INTERACTIVE, quiet, same, setup, idOf, link, unlink } = kit;
const { write, viewOf, sources, count, agree } = kit;

test('two devices converge over a direct link without a server', async () => {
  const ctx = await setup(['a', 'b']);
  const { a, b, hub } = ctx;
  await ctx.boot('a');
  await ctx.boot('b');
  assert.equal(a.running.active().sync, null);
  await write(a, 'one', 'first from a');
  await link(ctx, 'a', 'b');
  assert.ok(await same(hub, () => count(b).then((n) => n === 1)));
  assert.equal(b.running.active().keys.state().keys, 1);
  await write(b, 'two', 'from b');
  await write(a, 'three', 'later from a');
  assert.ok(await same(hub, agree(ctx, ['a', 'b'], 3)));
  assert.equal(a.running.active().queue.size(), 0);
  const [state] = sources(b);
  assert.equal(state.deviceId, idOf(ctx, 'a'));
  assert.ok(state.cursor >= 2);
  assert.equal(b.running.active().store.cursor(), 0);
});

test('the first accepted peer hello recovers a dropped hello', async () => {
  const ctx = await setup(['a', 'b']);
  const { a, b, hub } = ctx;
  const first = new Map();
  hub.tamper = (from, to, text) => {
    if (JSON.parse(text).t !== 'hello' || first.has(from)) return text;
    first.set(from, text);
    return '{}';
  };
  await ctx.boot('a');
  await ctx.boot('b');
  await write(a, 'record', 'durable source note');
  await link(ctx, 'a', 'b');
  assert.equal(first.size, 2);
  assert.equal(b.running.active().keys.state().keys, 0);
  const admin = idOf(ctx, 'a');
  assert.equal(await b.running.frame(admin, first.get(admin)), true);
  assert.ok(await same(hub, agree(ctx, ['a', 'b'], 1)));
  assert.equal(b.running.active().keys.state().keys, 1);
});

test('three devices with intermittent links converge', async () => {
  const ctx = await setup(['a', 'b', 'c']);
  const { a, b, c, hub } = ctx;
  for (const label of ctx.labels) await ctx.boot(label);
  await link(ctx, 'a', 'b');
  await link(ctx, 'a', 'c');
  assert.ok(await same(hub, () => c.running.active().keys.state().keys === 1));
  await unlink(ctx, 'a', 'c');
  await write(a, 'a1', 'a offline write');
  await write(c, 'c1', 'c offline write');
  assert.ok(await same(hub, agree(ctx, ['a', 'b'], 1)));
  await write(b, 'b1', 'b write');
  assert.ok(await same(hub, agree(ctx, ['a', 'b'], 2)));
  await unlink(ctx, 'a', 'b');
  await link(ctx, 'b', 'c');
  assert.ok(await same(hub, agree(ctx, ['b', 'c'], 3)));
  await write(a, 'a2', 'a again');
  await link(ctx, 'a', 'b');
  assert.ok(await same(hub, agree(ctx, ['a', 'b', 'c'], 4)));
  const cursors = sources(b).map((item) => item.cursor);
  assert.equal(cursors.length, 2);
  assert.ok(cursors.every((value) => value > 0));
  assert.equal(c.running.active().peers.state().length, 1);
  assert.equal(await count(a), 4);
});

test('records are pulled in bounded pages', async () => {
  const ctx = await setup(['a', 'b']);
  const { a, b, hub } = ctx;
  await ctx.boot('a');
  await ctx.boot('b');
  for (let i = 0; i < 80; i++) await write(a, `n${i}`, `text ${i}`);
  await link(ctx, 'a', 'b');
  assert.ok(await same(hub, agree(ctx, ['a', 'b'], 80)));
  const frames = hub.frames.map((item) => JSON.parse(item.text));
  const pulls = frames.filter((item) => item.t === 'pull');
  assert.ok(pulls.length >= 3);
  assert.ok(pulls.every((item) => item.limit <= 32));
  const batches = frames.filter((item) => item.t === 'batch');
  assert.ok(batches.every((item) => item.items.length <= 32));
  assert.equal(b.running.active().store.stats().applied, 80);
});

test('forged records from a peer never materialize', async () => {
  const ctx = await setup(['a', 'b']);
  const { a, b, hub } = ctx;
  await ctx.boot('a');
  await ctx.boot('b');
  await write(a, 'real', 'genuine');
  await link(ctx, 'a', 'b');
  assert.ok(await same(hub, agree(ctx, ['a', 'b'], 1)));
  hub.tamper = (from, to, text) => {
    const frame = JSON.parse(text);
    if (frame.t !== 'batch') return text;
    frame.items = frame.items.map((item) => {
      const record = JSON.parse(item);
      const flip = record.ct.endsWith('A') ? 'B' : 'A';
      record.ct = record.ct.slice(0, -1) + flip;
      return JSON.stringify(record);
    });
    return JSON.stringify(frame);
  };
  await write(a, 'forged', 'will be altered');
  const stats = () => b.running.active().store.stats();
  const source = `peer:${idOf(ctx, 'a')}`;
  const cursor = () => b.running.active().store.cursor(source);
  assert.ok(await same(hub, () => cursor() === 2));
  const items = JSON.parse(await viewOf(b));
  assert.deepEqual(
    items.map((item) => item.id),
    ['real'],
  );
  assert.equal(stats().applied, 1);
});

test('a revoked device is dropped and gets nothing new', async () => {
  const ctx = await setup(['a', 'b', 'c']);
  const { lib, alice, a, b, c, hub } = ctx;
  for (const label of ctx.labels) await ctx.boot(label);
  await link(ctx, 'a', 'b');
  await link(ctx, 'a', 'c');
  await write(a, 'before', 'seen by all');
  assert.ok(await same(hub, agree(ctx, ['a', 'b', 'c'], 1)));
  await alice.revoke('b');
  await build.learn(lib, a);
  await a.running.membershipChanged();
  await quiet(hub);
  const denied = hub.denied.some(
    ([who, id]) => who === 'a' && id === idOf(ctx, 'b'),
  );
  assert.ok(denied);
  assert.deepEqual(
    a.running
      .active()
      .peers.state()
      .map((item) => item.deviceId),
    [idOf(ctx, 'c')],
  );
  const mark = hub.frames.length;
  await write(a, 'after', 'secret from the revoked device');
  assert.ok(await same(hub, () => count(c).then((n) => n === 2)));
  assert.equal(await count(b), 1);
  const queued = a.running.active().queue.list(100);
  assert.ok(queued.every((item) => item.recipient !== idOf(ctx, 'b')));
  const toB = hub.frames.slice(mark).filter((i) => i.to === idOf(ctx, 'b'));
  assert.equal(toB.length, 0);
  assert.equal(await a.running.frame(idOf(ctx, 'b'), '{"t":"hello"}'), false);
  void b;
});

test('a peer that is not a member is refused', async () => {
  const ctx = await setup(['a', 'b']);
  const { a } = ctx;
  await ctx.boot('a');
  const stranger = 'f'.repeat(64);
  assert.equal(await a.running.active().peers.attach(stranger), false);
  assert.deepEqual(ctx.hub.denied, [['a', stranger]]);
  assert.equal(await a.running.frame(stranger, '{"t":"pull","n":1}'), false);
});

test('membership history is exchanged over the link', async () => {
  const ctx = await setup(['a', 'b']);
  const { lib, alice, a, b, hub } = ctx;
  await ctx.boot('a');
  await ctx.boot('b');
  await alice.admit('c', INTERACTIVE);
  await alice.revoke('c');
  await build.learn(lib, a);
  await a.running.membershipChanged();
  const before = await b.store.status();
  await link(ctx, 'a', 'b');
  const target = (await alice.store.status()).head;
  const learned = async () => (await b.store.status()).head === target;
  assert.ok(await same(hub, learned));
  const after = await b.store.status();
  assert.notEqual(after.head, before.head);
  assert.ok(after.state.revoked.size > 0);
});
