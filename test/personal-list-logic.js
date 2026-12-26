'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/account-build.js');
const { createPersonalNode } = require('./fixtures/personal-node.js');
const { createUntil } = require('./fakes.js');

const STATIC = '../application/static/';
const WAIT_MS = 5000;
const HOUR_MS = 3600000;
const ERASED = { salt: '', content: null, erased: true };

const pause = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const until = createUntil({ waitMs: WAIT_MS, stepMs: 5 });

const setup = async (t) => {
  const lib = await build.load();
  const alice = await build.createUser(lib, 'alice');
  await alice.add('b', 'full', 2);
  const accounts = (userId) => (userId === alice.userId ? alice.state() : null);
  const node = await createPersonalNode({ accounts });
  t.after(() => node.close());
  const { open } = require('globalstorage');
  const { productSchema } = await import(`${STATIC}storage-schema.js`);
  const { createPersonalSync } = await import(`${STATIC}personal-sync.js`);
  // Each call is a new device of alice with its own storage; `wrap` sits
  // between it and the node
  const deviceOf = async (label, wrap = (api) => api, now = Date.now) => {
    const storage = await open({ memory: true, schema: productSchema });
    await storage.keys.loadOrCreate('xxii-protected-state', 'data', {});
    const device = alice.devices[label];
    const client = node.clientOf(alice.userId);
    const told = new Set();
    const refused = [];
    const broadcast = (name, data) => {
      if (name === 'personal/refused') refused.push(data);
      if (name === 'personal/changed') for (const id of data.ids) told.add(id);
    };
    const sync = createPersonalSync({
      storage,
      node: wrap(client.api),
      broadcast,
      now,
      account: async () => ({
        userId: alice.userId,
        deviceId: device.deviceId,
        state: alice.state(),
        signPrivate: device.keys.signPrivate,
        seed: async (number) => alice.seedOf(number),
      }),
    });
    t.after(async () => {
      await sync.stop();
      await storage.close();
    });
    await sync.start();
    return { sync, client, told, refused };
  };
  const nameOf = async (clear) => {
    const key = await lib.keys.nameKey(alice.seedOf(0), alice.userId);
    return lib.keys.nameOf(key, clear);
  };
  return { alice, node, deviceOf, nameOf };
};

const valueOf = async (device, entity, target) => {
  const page = await device.sync.api.query({ entity, target });
  return page.items[0].value;
};

const isSettled = async (device, target) => {
  const isPending = await device.sync.isPending(target);
  return !isPending;
};

const contact = (target, fields) => ({ entity: 'contacts', target, fields });

const removal = (entity, target) => ({ entity, target, gone: true });

// The node answers these methods with `code` while it is set
const refusalOf = (methods) => {
  const refusal = { code: '', calls: 0 };
  refusal.wrap = (api) => ({
    online: () => api.online(),
    call: async (method, args) => {
      if (refusal.code === '' || !methods.includes(method)) {
        return api.call(method, args);
      }
      refusal.calls++;
      throw Object.assign(new Error(refusal.code), { code: refusal.code });
    },
  });
  return refusal;
};

// The node takes an append while `closed`, and its answer waits
const gateOf = () => {
  const gate = { closed: false, held: 0, open: null };
  const opened = new Promise((resolve) => {
    gate.open = resolve;
  });
  gate.wrap = (api) => ({
    online: () => api.online(),
    call: async (method, args) => {
      const result = await api.call(method, args);
      if (method === 'chats/append' && gate.closed) {
        gate.held++;
        await opened;
      }
      return result;
    },
  });
  return gate;
};

test('two devices offline change different fields of one record', async (t) => {
  const ctx = await setup(t);
  const a = await ctx.deviceOf('a');
  const b = await ctx.deviceOf('b');
  const target = 'contacts:bob';
  await a.sync.api.mutate(contact(target, { name: 'Bob', at: 1 }));
  await until(() => isSettled(a, target), 'the first write');
  await b.sync.reconnected();
  assert.deepEqual(await valueOf(b, 'contacts', target), {
    name: 'Bob',
    at: 1,
  });
  a.client.online = false;
  b.client.online = false;
  await a.sync.api.mutate(contact(target, { name: 'Robert' }));
  await b.sync.api.mutate(contact(target, { at: 5 }));
  a.client.online = true;
  b.client.online = true;
  await Promise.all([a.sync.reconnected(), b.sync.reconnected()]);
  const isBoth = async () => {
    const isA = await isSettled(a, target);
    const isB = await isSettled(b, target);
    return isA && isB;
  };
  await until(isBoth, 'both changes');
  await a.sync.reconnected();
  await b.sync.reconnected();
  const both = { name: 'Robert', at: 5 };
  assert.deepEqual(await valueOf(a, 'contacts', target), both);
  assert.deepEqual(await valueOf(b, 'contacts', target), both);
  const list = ctx.node.listOf(ctx.alice.userId);
  assert.equal(list.index.size, 1);
  const refused = ctx.node.refused.filter((code) => code === 'entry/prior');
  assert.equal(refused.length, 1);
});

test('a new device reads living records and refuses a gap', async (t) => {
  const ctx = await setup(t);
  const a = await ctx.deviceOf('a');
  const list = ctx.node.listOf(ctx.alice.userId);
  const write = async (target, fields) => {
    await a.sync.api.mutate(contact(target, fields));
    await until(() => isSettled(a, target), target);
  };
  await write('contacts:x', { name: 'X' });
  await until(() => list.checkpoint > 0, 'a checkpoint');
  await write('contacts:y', { name: 'Y' });
  await a.sync.api.mutate({
    entity: 'contacts',
    target: 'contacts:x',
    gone: true,
  });
  await until(() => isSettled(a, 'contacts:x'), 'the removal');
  await write('contacts:z', { name: 'Z' });
  assert.equal(list.index.size, 2);
  const before = ctx.node.calls.length;
  const b = await ctx.deviceOf('b');
  assert.equal(b.sync.state().state, 'ready');
  const calls = ctx.node.calls.slice(before);
  const reads = calls.filter((call) => call.method === 'personal/read');
  const asked = reads.flatMap((call) => call.args.names).sort();
  assert.deepEqual(asked, [...list.index.keys()].sort());
  assert.equal(await valueOf(b, 'contacts', 'contacts:x'), null);
  assert.deepEqual(await valueOf(b, 'contacts', 'contacts:y'), { name: 'Y' });
  assert.deepEqual(await valueOf(b, 'contacts', 'contacts:z'), { name: 'Z' });
  ctx.node.hidden.add(await ctx.nameOf('contacts:y'));
  const c = await ctx.deviceOf('b');
  assert.deepEqual(c.sync.state().code, 'personal/index');
  assert.equal(c.sync.state().state, 'failed');
  assert.equal(await valueOf(c, 'contacts', 'contacts:z'), null);
});

test('erased entries hold a device back only until a checkpoint', async (t) => {
  const ctx = await setup(t);
  const target = 'contacts:x';
  const list = ctx.node.listOf(ctx.alice.userId);
  const gone = new Set();
  // A link of a path has no content and stays as it is
  const shown = (entry) => {
    const isGone = 'content' in entry && gone.has(entry.seq);
    return isGone ? { ...entry, ...ERASED } : entry;
  };
  const erasing = (api) => ({
    online: () => api.online(),
    call: async (method, args) => {
      const page = await api.call(method, args);
      return page.entries
        ? { ...page, entries: page.entries.map(shown) }
        : page;
    },
  });
  let ahead = 0;
  let reads = 0;
  const now = () => {
    reads++;
    return Date.now() + ahead;
  };
  const a = await ctx.deviceOf('a', undefined, now);
  // A write reads the clock for its stamp and then for its checkpoint
  const write = async (fields) => {
    const checked = reads + 2;
    await a.sync.api.mutate(contact(target, fields));
    await until(() => isSettled(a, target), 'the write');
    await until(() => reads === checked, 'the check for a checkpoint');
  };
  const writeWithCheckpoint = async (fields) => {
    const { checkpoint } = list;
    ahead = 2 * HOUR_MS;
    await write(fields);
    await until(() => list.checkpoint > checkpoint, 'a checkpoint');
    await a.sync.reconnected();
    ahead = 0;
  };
  const eraseReplaced = async () => {
    const { seq } = await list.log.head();
    const living = [...list.index.values(), list.checkpoint];
    for (let i = 1; i <= seq; i++) if (!living.includes(i)) gone.add(i);
  };
  await writeWithCheckpoint({ name: 'one' });
  const b = await ctx.deviceOf('b', erasing);
  assert.deepEqual(await valueOf(b, 'contacts', target), { name: 'one' });
  b.client.online = false;
  await write({ name: 'two' });
  await writeWithCheckpoint({ name: 'three' });
  await eraseReplaced();
  assert.deepEqual([...gone], [1, 2, 3]);
  b.client.online = true;
  await b.sync.reconnected();
  assert.equal(b.sync.state().state, 'ready');
  assert.deepEqual(await valueOf(b, 'contacts', target), { name: 'three' });
  b.client.online = false;
  await write({ name: 'four' });
  await write({ name: 'five' });
  await eraseReplaced();
  b.client.online = true;
  await b.sync.reconnected();
  assert.equal(b.sync.state().state, 'ready');
  assert.deepEqual(await valueOf(b, 'contacts', target), { name: 'three' });
  await writeWithCheckpoint({ name: 'six' });
  await eraseReplaced();
  await b.sync.reconnected();
  assert.equal(b.sync.state().state, 'ready');
  assert.deepEqual(await valueOf(b, 'contacts', target), { name: 'six' });
});

test('a left draft goes to the list and a send removes it', async (t) => {
  const ctx = await setup(t);
  const a = await ctx.deviceOf('a');
  const b = await ctx.deviceOf('b');
  const { planOps } = await import(`${STATIC}personal-merge.js`);
  const chat = 'group:closed:abcdefghijklmnopqrstuA';
  const input = { text: 'unsent', mentions: [] };
  const left = { type: 'edit', key: chat, input };
  const ops = planOps('drafts', left, {}, {});
  const { target } = ops[0];
  await a.sync.api.mutate(ops[0]);
  await until(() => isSettled(a, target), 'the draft');
  await b.sync.reconnected();
  const draft = await valueOf(b, 'drafts', target);
  assert.equal(draft.text, 'unsent');
  await a.sync.sent(chat);
  assert.equal(await valueOf(a, 'drafts', target), null);
  await until(() => isSettled(a, target), 'the removal');
  await b.sync.reconnected();
  assert.equal(await valueOf(b, 'drafts', target), null);
  assert.equal(ctx.node.listOf(ctx.alice.userId).index.size, 0);
});

test('a device refuses a checkpoint out of its place', async (t) => {
  const ctx = await setup(t);
  const a = await ctx.deviceOf('a');
  const write = async (target, fields) => {
    await a.sync.api.mutate(contact(target, fields));
    await until(() => isSettled(a, target), target);
  };
  await write('contacts:x', { name: 'X' });
  await write('contacts:y', { name: 'Y' });
  const list = ctx.node.listOf(ctx.alice.userId);
  const { head } = await list.log.read({ limit: 1 });
  const lib = await import(`${STATIC}personal-list.js`);
  const live = await lib.liveOf(list.index);
  const { alice } = ctx;
  const stale = await lib.createCheckpoint({
    userId: alice.userId,
    deviceId: alice.devices.a.deviceId,
    signPrivate: alice.devices.a.keys.signPrivate,
    number: alice.state().number,
    live,
    prev: head.seq - 1,
  });
  ctx.node.loose = true;
  const client = ctx.node.clientOf(alice.userId);
  const chat = `personal:${alice.userId}`;
  const answer = await client.call('chats/append', { chat, ops: [stale.text] });
  assert.equal(answer.results[0].status, 'stored');
  const b = await ctx.deviceOf('b');
  assert.equal(b.sync.state().state, 'failed');
  assert.equal(b.sync.state().code, 'personal/index');
  await a.sync.reconnected();
  assert.equal(a.sync.state().code, 'personal/index');
});

test('a removal while the first write is out holds', async (t) => {
  const ctx = await setup(t);
  const gate = gateOf();
  const a = await ctx.deviceOf('a', gate.wrap);
  const target = 'contacts:eve';
  const list = ctx.node.listOf(ctx.alice.userId);
  gate.closed = true;
  await a.sync.api.mutate(contact(target, { name: 'Eve' }));
  await until(() => gate.held > 0, 'the first write out');
  assert.equal(list.index.size, 1);
  await a.sync.api.mutate(removal('contacts', target));
  assert.equal(await valueOf(a, 'contacts', target), null);
  gate.closed = false;
  gate.open();
  await until(() => isSettled(a, target), 'the removal');
  assert.equal(await valueOf(a, 'contacts', target), null);
  assert.equal(list.index.size, 0);
  const b = await ctx.deviceOf('b');
  assert.equal(await valueOf(b, 'contacts', target), null);
});

test('a removal waits for its first write over a restart', async (t) => {
  const ctx = await setup(t);
  const gate = gateOf();
  const a = await ctx.deviceOf('a', gate.wrap);
  const target = 'contacts:eve';
  const list = ctx.node.listOf(ctx.alice.userId);
  gate.closed = true;
  await a.sync.api.mutate(contact(target, { name: 'Eve' }));
  await until(() => gate.held > 0, 'the first write out');
  await a.sync.api.mutate(removal('contacts', target));
  await a.sync.stop();
  gate.closed = false;
  gate.open();
  assert.equal(list.index.size, 1);
  await a.sync.start();
  await until(() => isSettled(a, target), 'the removal');
  assert.equal(list.index.size, 0);
  assert.equal(await valueOf(a, 'contacts', target), null);
});

test('a draft sent at once does not come back', async (t) => {
  const ctx = await setup(t);
  const gate = gateOf();
  const a = await ctx.deviceOf('a', gate.wrap);
  const { planOps } = await import(`${STATIC}personal-merge.js`);
  const chat = 'group:closed:abcdefghijklmnopqrstuA';
  const left = { type: 'edit', key: chat, input: { text: 'hi', mentions: [] } };
  const ops = planOps('drafts', left, {}, {});
  const { target } = ops[0];
  gate.closed = true;
  await a.sync.api.mutate(ops[0]);
  await until(() => gate.held > 0, 'the draft out');
  await a.sync.sent(chat);
  gate.closed = false;
  gate.open();
  await until(() => isSettled(a, target), 'the removal');
  assert.equal(await valueOf(a, 'drafts', target), null);
  const b = await ctx.deviceOf('b');
  assert.equal(await valueOf(b, 'drafts', target), null);
});

test('a record removed before it went out never goes', async (t) => {
  const ctx = await setup(t);
  const a = await ctx.deviceOf('a');
  const target = 'contacts:eve';
  a.client.online = false;
  await a.sync.api.mutate(contact(target, { name: 'Eve' }));
  await a.sync.api.mutate(removal('contacts', target));
  assert.equal(await a.sync.isPending(target), false);
  a.client.online = true;
  await a.sync.reconnected();
  await pause(50);
  const appends = ctx.node.calls.filter((c) => c.method === 'chats/append');
  assert.deepEqual(appends, []);
});

test('records applied before a sync breaks off are told', async (t) => {
  const ctx = await setup(t);
  const a = await ctx.deviceOf('a');
  const list = ctx.node.listOf(ctx.alice.userId);
  const broken = { method: '', calls: 0 };
  const wrap = (api) => ({
    online: () => api.online(),
    call: async (method, args) => {
      const isBroken = method === broken.method && ++broken.calls === 2;
      if (isBroken) {
        throw Object.assign(new Error('offline'), { code: 'sync/offline' });
      }
      return api.call(method, args);
    },
  });
  const ids = ['contacts:first'];
  await a.sync.api.mutate(contact(ids[0], { name: 'First' }));
  await until(() => list.checkpoint > 0, 'a checkpoint');
  const b = await ctx.deviceOf('b', wrap);
  for (let i = 0; i < 150; i++) ids.push(`contacts:n${i}`);
  const batch = ids.slice(1).map((id) => contact(id, { name: id }));
  await a.sync.api.mutate({ batch });
  await until(() => list.index.size === ids.length, 'all written');
  const heldOf = async (device) => {
    const held = [];
    for (const id of ids) {
      const value = await valueOf(device, 'contacts', id);
      if (value !== null) held.push(id);
    }
    return held;
  };
  const isPart = (held) => held.length > 1 && held.length < ids.length;
  assert.deepEqual(await heldOf(b), [ids[0]]);
  b.told.clear();
  broken.method = 'chats/read';
  await b.sync.reconnected();
  const later = await heldOf(b);
  assert.ok(isPart(later), `later entries: ${later.length}`);
  assert.deepEqual([...b.told].sort(), later.slice(1).sort());
  await b.sync.reconnected();
  assert.equal(b.told.size, ids.length - 1);
  broken.method = 'personal/read';
  broken.calls = 0;
  const c = await ctx.deviceOf('b', wrap);
  const first = await heldOf(c);
  assert.ok(isPart(first), `a first read: ${first.length}`);
  assert.deepEqual([...c.told].sort(), first.sort());
});

test('a list read that breaks off is made again by itself', async (t) => {
  const ctx = await setup(t);
  const refusal = refusalOf(['personal/index']);
  const a = await ctx.deviceOf('a');
  const b = await ctx.deviceOf('b', refusal.wrap);
  const target = 'contacts:eve';
  await a.sync.api.mutate(contact(target, { name: 'Eve' }));
  await until(() => isSettled(a, target), 'the write');
  refusal.code = 'ETIMEOUT';
  await b.sync.reconnected();
  assert.equal(await valueOf(b, 'contacts', target), null);
  refusal.code = '';
  const isRead = async () => {
    const value = await valueOf(b, 'contacts', target);
    return value !== null;
  };
  await until(isRead, 'the read made again');
  refusal.code = 'admission/required';
  refusal.calls = 0;
  await b.sync.reconnected();
  await pause(1200);
  assert.equal(refusal.calls, 1);
});

const replacing = [
  {
    name: 'a contact removed elsewhere after an own change stays away',
    own: (target) => contact(target, { name: 'mine' }),
    other: (target) => removal('contacts', target),
    value: null,
  },
  {
    name: 'a contact made again elsewhere after an own removal stays',
    own: (target) => removal('contacts', target),
    other: (target) => contact(target, { name: 'again' }),
    value: { name: 'again' },
  },
];

for (const { name, own, other, value } of replacing) {
  test(name, async (t) => {
    const ctx = await setup(t);
    const refusal = refusalOf(['personal/index']);
    const later = () => Date.now() + 2 * 60 * 60 * 1000;
    const a = await ctx.deviceOf('a', refusal.wrap);
    const b = await ctx.deviceOf('b', undefined, later);
    const target = 'contacts:eve';
    const list = ctx.node.listOf(ctx.alice.userId);
    await b.sync.api.mutate(contact(target, { name: 'first' }));
    await until(() => list.checkpoint > 0, 'the first checkpoint');
    await a.sync.reconnected();
    const before = list.ops.size;
    refusal.code = 'sync/offline';
    await a.sync.api.mutate(own(target));
    await until(() => list.ops.size > before, 'the own write on the node');
    await b.sync.reconnected();
    const { checkpoint } = list;
    await b.sync.api.mutate(other(target));
    await until(() => list.checkpoint > checkpoint, 'a later checkpoint');
    refusal.code = '';
    await a.sync.reconnected();
    await until(() => isSettled(a, target), 'the own write to end');
    await a.sync.restart();
    await pause(50);
    await b.sync.reconnected();
    assert.deepEqual(await valueOf(a, 'contacts', target), value);
    assert.deepEqual(await valueOf(b, 'contacts', target), value);
  });
}

test('trust replaces reused positions in the personal list', async (t) => {
  const ctx = await setup(t);
  const { alice } = ctx;
  const accounts = () => alice.state();
  const restored = await createPersonalNode({ accounts });
  t.after(() => restored.close());
  let live = ctx.node.clientOf(alice.userId);
  const a = await ctx.deviceOf('a', () => ({
    online: () => true,
    call: async (method, args) => {
      if (method !== 'chats/find') return live.call(method, args);
      const { log } = restored.listOf(alice.userId);
      const found = await Promise.all(args.ops.map((op) => log.find(op)));
      return { entries: found.filter(Boolean) };
    },
  }));
  const target = 'contacts:bob';
  const lost = 'contacts:ann';
  const b = await ctx.deviceOf('b');
  await b.sync.api.mutate(contact(target, { name: 'before' }));
  await until(() => isSettled(b, target), target);
  await a.sync.reconnected();
  await a.sync.api.mutate(contact(lost, { name: 'Ann' }));
  await until(() => isSettled(a, lost), lost);
  const clash = 'contacts:eve';
  await a.sync.api.mutate(contact(clash, { name: 'old' }));
  await until(() => isSettled(a, clash), clash);
  const saved = ctx.node.listOf(alice.userId);
  const at = saved.index.get(await ctx.nameOf(lost));
  const { entries } = await saved.log.read({ after: at - 1, limit: 1 });
  live = restored.clientOf(alice.userId);
  const c = await ctx.deviceOf('b', () => live.api);
  await c.sync.api.mutate(contact(target, { name: 'now' }));
  await until(() => isSettled(c, target), 'new value at the same position');
  await c.sync.api.mutate(contact(clash, { name: 'kept' }));
  await until(() => isSettled(c, clash), clash);
  await a.sync.reconnected();
  assert.equal((await valueOf(a, 'contacts', target)).name, 'before');
  await a.sync.recover('');
  const list = restored.listOf(alice.userId);
  await until(() => list.ops.has(entries[0].operation), 'same operation');
  assert.equal(list.ops.get(entries[0].operation).text, entries[0].content.op);
  await a.sync.reconnected();
  assert.equal(a.sync.state().state, 'ready');
  assert.equal((await valueOf(a, 'contacts', target)).name, 'now');
  assert.equal((await valueOf(a, 'contacts', lost)).name, 'Ann');
  await until(() => a.refused.length > 0, 'the node refuses a change');
  assert.deepEqual(restored.refused, ['entry/prior']);
  assert.deepEqual(a.refused, [{ code: 'entry/prior' }]);
  assert.equal((await valueOf(a, 'contacts', clash)).name, 'kept');
});

test('a living value on another path still needs its content', async (t) => {
  const ctx = await setup(t);
  const a = await ctx.deviceOf('a');
  for (const name of ['one', 'two', 'three']) {
    const target = `contacts:${name}`;
    await a.sync.api.mutate(contact(target, { name }));
    await until(() => isSettled(a, target), name);
  }
  const asked = [];
  const b = await ctx.deviceOf('b', (api) => ({
    online: api.online,
    call: async (method, args) => {
      const page = await api.call(method, args);
      if (method !== 'personal/read') return page;
      asked.push(args.names);
      if (asked.length > 1) return page;
      const entries = page.entries.map((entry) => {
        if (entry.seq === 1) return entry;
        const { seq, period, operation, prev, skip, digest, hash } = entry;
        return { seq, period, operation, prev, skip, digest, hash };
      });
      return { ...page, entries };
    },
  }));
  assert.equal(b.sync.state().state, 'ready');
  assert.deepEqual(
    asked.map((names) => names.length),
    [3, 2],
  );
  assert.deepEqual(await valueOf(b, 'contacts', 'contacts:two'), {
    name: 'two',
  });
});
