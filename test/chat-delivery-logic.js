'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { setTimeout: pause } = require('node:timers/promises');
const { createKit } = require('./fixtures/multi-device/chats-kit.js');
const { productStorage } = require('./fixtures/storage.js');

const digest = (text) => createHash('sha256').update(text).digest('hex');

const until = async (done, wait = 3000) => {
  const end = Date.now() + wait;
  while (true) {
    if (await done()) return;
    if (Date.now() > end) assert.fail('Delivery timed out');
    await pause(5);
  }
};

const setup = async (t) => {
  const kit = await createKit({});
  const alice = await kit.user('alice');
  const bob = await kit.user('bob');
  const { userId } = alice;
  const pair = kit.lib.ids.conversationIdOf(userId, bob.userId);
  const chat = `direct:${pair}`;
  const keys = await kit.keysFor(alice, 'a', chat, [alice, bob]);
  const message = (content, target = '') =>
    kit.seal(alice, 'a', keys.key, {
      scope: chat,
      type: target ? 'edit' : 'message',
      target,
      body: target ? { content, edited: 5 } : kit.message(content),
    });
  const storage = await productStorage();
  const entries = [];
  const add = (text) => {
    const seq = entries.length + 1;
    const operation = JSON.parse(text).opId;
    const content = { op: text, shown: seq };
    entries.push({ seq, operation, content, period: 1 });
    return operation;
  };
  const reads = [];
  const copy = {
    head: async () => ({ seq: entries.length }),
    find: async (op) => entries.find((e) => e?.operation === op) ?? null,
    read: async ({ before, limit }) => {
      assert.ok(limit <= 64);
      reads.push({ before, limit });
      const from = Math.max(1, before - limit);
      const page = entries.slice(from - 1, before - 1);
      const missing = [];
      page.forEach((entry, i) => {
        if (!entry) missing.push({ first: from + i, last: from + i });
      });
      const next = from > 1 ? from : null;
      return { entries: page.filter(Boolean), missing, next };
    },
  };
  const remote = new Map();
  const calls = [];
  const pending = new Map();
  const peer = { pending, replica: 'B', blocked: false, refuse: new Map() };
  const nodes = {
    async call(id, method, args) {
      assert.equal(id, pair);
      assert.equal(args.chat, chat);
      calls.push({ method, ...args });
      if (peer.before) await peer.before(method);
      if (method === 'chats/mark') return true;
      assert.ok(args.ops.length > 0 && args.ops.length <= 64);
      if (method === 'chats/have') {
        const ops = [];
        for (const [op, hash] of args.ops) {
          if (remote.has(op) && digest(remote.get(op)) === hash) ops.push(op);
        }
        return { ops };
      }
      assert.equal(method, 'chats/append');
      peer.sizes?.push(Buffer.byteLength(JSON.stringify(args)));
      const results = args.ops.map((text) => {
        const { opId } = JSON.parse(text);
        const code = peer.refuse.get(opId);
        if (code) return { status: 'refused', code };
        const status = remote.has(opId) ? 'duplicate' : 'stored';
        remote.set(opId, text);
        return { status, code: '' };
      });
      if (peer.lost) {
        peer.lost = false;
        throw new Error('lost reply');
      }
      return { results };
    },
  };
  const errors = [];
  const options = {
    storage,
    userId,
    nodes,
    copyOf: () => peer.copy ?? copy,
    replica: () => 'A',
    remote: () => peer.replica,
    heldOf: async () => (peer.blocked ? 'chat/blocked' : ''),
    pending: (chat, id) => pending.get(id),
    pendingKey: (chat, commit) => peer.keys?.get(commit),
    keyOf: async (chat, commit) =>
      entries.find(
        (entry) =>
          entry && kit.entry.readStored(entry).entry.body?.commit === commit,
      ),
    place: async (chat, item) => peer.place?.(item),
    verify: async (chat, entry) => {
      const parsed = kit.entry.readStored(entry).entry;
      const user = parsed.header.userId === userId ? alice : bob;
      await kit.entry.verifyListEntry(parsed, user.state());
      return parsed;
    },
    changed: () => {},
    report: (error) => errors.push(error),
  };
  const { createChatDelivery } =
    await import('../application/static/chat-delivery.js');
  const open = () => createChatDelivery(options);
  const ctx = { delivery: open() };
  ctx.restart = () => {
    ctx.delivery.close();
    ctx.delivery = open();
    ctx.delivery.kick(chat);
  };
  t.after(async () => {
    ctx.delivery.close();
    await storage.close();
    assert.deepEqual(errors, []);
  });
  return Object.assign(ctx, {
    kit,
    alice,
    bob,
    chat,
    keys,
    entries,
    add,
    reads,
    message,
    remote,
    calls,
    peer,
  });
};

test('a pass waits at a hole and checks past 64 matches', async (t) => {
  const ctx = await setup(t);
  const { chat, keys, message, add, entries, calls, remote, reads } = ctx;
  add(keys.text);
  const target = add(await message('earlier'));
  add(await message('later', target));
  for (let i = 0; i < 64; i++) {
    const text = await message(`known ${i}`);
    remote.set(add(text), text);
  }
  const hole = entries[1];
  entries[1] = null;
  ctx.delivery.kick(chat);
  await until(() => reads.length === 2);
  assert.deepEqual(reads, [
    { before: 68, limit: 64 },
    { before: 4, limit: 3 },
  ]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].ops.length, 64);
  entries[1] = hole;
  ctx.restart();
  await until(() => remote.size === 67);
  assert.equal(reads[2].before, 4);
  assert.deepEqual(
    [...remote.values()].slice(-3),
    entries.slice(0, 3).map((entry) => entry.content.op),
  );
  await pause(30);
  ctx.restart();
  await pause(30);
  assert.equal(reads.length, 3);
  ctx.peer.replica = 'C';
  remote.clear();
  ctx.restart();
  await until(() => remote.size === 67);
  assert.equal(reads[3].before, 68);
});

test('lost replies and retries leave final refusals alone', async (t) => {
  const ctx = await setup(t);
  const { chat, keys, message, add, peer, calls, remote } = ctx;
  const key = add(keys.text);
  const refused = ['chats/conflict', 'entry/denied', 'entry/key'];
  const waits = ['chats/disk', 'chats/rate', 'blob/busy', 'entry/target'];
  for (const code of refused.concat(waits)) {
    peer.refuse.set(add(await message(code)), code);
  }
  peer.lost = true;
  ctx.delivery.kick(chat);
  await until(() => remote.has(key));
  ctx.restart();
  const failures = [...peer.refuse].slice(0, refused.length);
  const failed = ([id]) => ctx.delivery.failure(chat, id);
  await until(async () =>
    (await Promise.all(failures.map(failed))).every(Boolean),
  );
  assert.deepEqual(await Promise.all(failures.map(failed)), refused);
  const sent = calls.length;
  peer.refuse.clear();
  ctx.restart();
  await until(() => remote.size === waits.length + 1);
  const retry = calls
    .slice(sent)
    .filter((call) => call.method === 'chats/append')
    .flatMap((call) => call.ops);
  assert.equal(retry.length, waits.length);
  assert.deepEqual(await Promise.all(failures.map(failed)), refused);
});

test('only a newer shown mark survives a lost reply and restart', async (t) => {
  const ctx = await setup(t);
  const { chat, peer, calls } = ctx;
  peer.before = () => {
    throw Object.assign(new Error(), { code: 'entry/target' });
  };
  await ctx.delivery.mark(chat, 2, 'second');
  await until(() => calls.length === 1);
  await ctx.delivery.mark(chat, 4, 'fourth');
  await ctx.delivery.mark(chat, 3, 'third');
  peer.before = null;
  const before = calls.length;
  ctx.restart();
  await until(() => calls.length > before);
  assert.deepEqual(calls.at(-1), { method: 'chats/mark', chat, op: 'fourth' });
  await pause(30);
  ctx.restart();
  await pause(30);
  assert.equal(calls.length, before + 1);
});

test('a block stops a pass in flight without skipping', async (t) => {
  const ctx = await setup(t);
  const { chat, peer, keys, add, remote, calls } = ctx;
  add(keys.text);
  const gate = Promise.withResolvers();
  peer.before = () => gate.promise;
  ctx.delivery.kick(chat);
  await until(() => calls.length === 1);
  peer.blocked = true;
  gate.resolve();
  await pause(30);
  assert.equal(remote.size, 0);
  peer.blocked = false;
  ctx.restart();
  await until(() => remote.size === 1);
  assert.equal(calls[1].method, 'chats/have');
});

test('a second device brings the key and target first', async (t) => {
  const ctx = await setup(t);
  const { chat, keys, message, add, peer, remote, calls, alice, bob, kit } =
    ctx;
  const key = add(keys.text);
  const target = add(await message('target'));
  const other = await kit.keysFor(bob, 'a', chat, [alice, bob]);
  const foreign = add(other.text);
  for (let i = 0; i < 63; i++) {
    const text = await message(String(i));
    remote.set(add(text), text);
  }
  await alice.add('b');
  const edit = add(
    await kit.seal(alice, 'b', keys.key, {
      scope: chat,
      type: 'edit',
      target,
      body: { content: 'new', edited: 9 },
    }),
  );
  peer.before = () => {
    peer.before = null;
    throw new Error('lost have');
  };
  ctx.delivery.kick(chat);
  await until(() => calls.length === 1);
  ctx.restart();
  await until(() => remote.has(edit));
  assert.deepEqual(calls[0], calls[1]);
  assert.ok(calls[0].ops.some(([op]) => op === edit));
  assert.deepEqual([...remote.keys()].slice(-3), [key, target, edit]);
  assert.equal(remote.has(foreign), false);
});

test('a temporary key refusal holds dependent entries', async (t) => {
  const ctx = await setup(t);
  const { chat, keys, message, add, peer, remote, calls } = ctx;
  const key = add(keys.text);
  const first = add(await message('first'));
  peer.refuse.set(key, 'chats/rate');
  peer.refuse.set(first, 'entry/key');
  ctx.delivery.kick(chat);
  await until(() => calls.some(({ method }) => method === 'chats/append'));
  await pause(50);
  assert.equal(await ctx.delivery.failure(chat, first), '');
  peer.refuse.clear();
  ctx.delivery.kick(chat, true);
  await until(() => remote.size === 2);
  assert.deepEqual([...remote.keys()], [key, first]);
});

test('a lost reply never advances a pass after closing', async (t) => {
  const ctx = await setup(t);
  const { chat, keys, add, calls, peer, remote } = ctx;
  add(keys.text);
  const gate = Promise.withResolvers();
  peer.before = () => gate.promise;
  ctx.delivery.kick(chat);
  await until(() => calls.length === 1);
  ctx.delivery.close();
  gate.resolve();
  await pause(20);
  assert.equal(remote.size, 0);
  ctx.restart();
  await until(() => remote.size === 1);
  assert.deepEqual(calls[0], calls[1]);
});

test('a missing key waits and goes first when it arrives', async (t) => {
  const ctx = await setup(t);
  const { chat, message, peer, keys, add, calls, remote } = ctx;
  const id = add(await message('needs a key'));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  peer.refuse.set(id, 'entry/key');
  ctx.delivery.kick(chat);
  t.mock.timers.tick(0);
  await until(() => calls.length > 1);
  await pause(30);
  assert.equal(await ctx.delivery.failure(chat, id), '');
  const key = add(keys.text);
  peer.refuse.clear();
  ctx.delivery.kick(chat);
  t.mock.timers.tick(0);
  await until(() => remote.size === 2);
  assert.deepEqual([...remote.keys()], [key, id]);
});

test('a blocked offer leaves no work for another account', async (t) => {
  const ctx = await setup(t);
  const { chat, peer, message, calls } = ctx;
  const text = await message('blocked');
  const { opId } = JSON.parse(text);
  peer.pending.set(opId, text);
  peer.blocked = true;
  await ctx.delivery.offer({ chat, opId });
  peer.blocked = false;
  ctx.restart();
  await pause(30);
  assert.deepEqual(calls, []);
});

test('an upload rechecks an entry the recipient brought', async (t) => {
  const ctx = await setup(t);
  const { chat, message, add, peer, remote, calls } = ctx;
  const text = await message('by either path');
  const id = add(text);
  peer.refuse.set(id, 'entry/blobs');
  peer.place = (item) => {
    remote.set(id, item.text);
    peer.refuse.clear();
    throw Object.assign(new Error(), { code: 'blob/sent' });
  };
  ctx.delivery.kick(chat);
  await until(() => remote.size === 1);
  await pause(100);
  const have = calls.filter((call) => call.method === 'chats/have');
  assert.equal(have.length, 2);
  assert.equal(have[1].ops[0][0], id);
});

test('paged retries keep going past 64 waiting ids', async (t) => {
  const ctx = await setup(t);
  const { chat, peer, message, keys, add, remote, calls } = ctx;
  const key = add(keys.text);
  remote.set(key, keys.text);
  const waiting = [];
  for (let i = 0; i < 130; i++) {
    const id = add(await message(String(i)));
    peer.refuse.set(id, 'chats/disk');
    waiting.push(id);
  }
  ctx.delivery.kick(chat);
  const sent = () => calls.filter((c) => c.method === 'chats/append');
  await until(() => sent().length >= 3);
  await pause(60);
  assert.equal(remote.size, 1);
  for (const id of waiting.slice(65)) peer.refuse.delete(id);
  ctx.restart();
  await until(() => remote.size === 66);
  peer.refuse.clear();
  ctx.restart();
  await until(() => remote.size === 131);
  await until(async () => {
    for (const id of waiting) {
      if (await ctx.delivery.waiting(chat, id)) return false;
    }
    return true;
  });
  assert.ok(sent().every((call) => call.ops.length <= 64));
  const before = calls.length;
  ctx.restart();
  await pause(100);
  assert.equal(calls.length, before);
});

test('a restored replica repeats the pass at an unchanged head', async (t) => {
  const ctx = await setup(t);
  const { chat, keys, message, add, remote } = ctx;
  add(keys.text);
  add(await message('keep'));
  ctx.delivery.kick(chat);
  await until(() => remote.size === 2);
  await pause(30);
  remote.clear();
  await ctx.delivery.reset(chat);
  ctx.delivery.kick(chat);
  await until(() => remote.size === 2);
});

test('a pending key goes first even outside the retry page', async (t) => {
  const ctx = await setup(t);
  const { chat, message, keys, peer, remote } = ctx;
  const text = await message('queued');
  const { opId, key } = JSON.parse(text);
  peer.pending.set(opId, text);
  peer.keys = new Map([[key, keys.text]]);
  await ctx.delivery.offer({ chat, opId });
  await until(() => remote.has(opId));
  assert.deepEqual([...remote.values()], [keys.text, text]);
});

test('large entries go in small appends and none is left', async (t) => {
  const ctx = await setup(t);
  const { chat, keys, message, remote, peer } = ctx;
  const { open } = require('globalstorage');
  const { productSchema } =
    await import('../application/static/storage-schema.js');
  const node = await open({ memory: true, schema: productSchema });
  const home = await open({ memory: true, schema: productSchema });
  t.after(() => Promise.all([node.close(), home.close()]));
  const log = node.entryLog('chat-entry', chat);
  const copy = home.entryCopy('chat-entry', chat);
  const texts = [keys.text];
  for (let i = 0; i < 80; i++) {
    texts.push(await message(`${i} `.padEnd(65536, 'x')));
  }
  for (const [i, op] of texts.entries()) {
    const operation = JSON.parse(op).opId;
    await log.append([{ operation, content: { op, shown: i + 1 } }]);
    await copy.store(await log.read({ limit: 1 }));
  }
  peer.copy = copy;
  peer.sizes = [];
  peer.keys = new Map([[keys.key.commit, keys.text]]);
  ctx.delivery.kick(chat);
  await until(() => remote.size === texts.length, 30000);
  assert.ok(Math.max(...peer.sizes) < 530000, String(peer.sizes));
});
