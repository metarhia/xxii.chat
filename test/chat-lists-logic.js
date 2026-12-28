'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { setTimeout: pause } = require('node:timers/promises');

const { open } = require('globalstorage');

const build = require('./fixtures/multi-device/account-build.js');
const { createChatNode } = require('./fixtures/chat-node.js');
const { createUntil, flush, stubProperty } = require('./fakes.js');

const STATIC = '../application/static/';
const WAIT_MS = 5000;
const MEASURE_MS = 60000;
const HOUR_MS = 60 * 60 * 1000;
const RETRY_MS = 1000;
const ACCOUNT_PAGE = 256;
const SALT = 'chatListsLogicSaltAbcA';
const COPIED = 'b'.repeat(64);
const DATA_KEYS = ['xxii-protected-state', 'xxii-protected-bodies'];

const FILES = {
  claim: async () => {},
  copy: async () => {},
  seal: async () => ({ files: [], blobs: [], parts: 0 }),
  stage: async () => ({ blobs: [], parts: 0 }),
  release: async () => {},
  forget: async () => {},
  want: async () => {},
};

const coded = (code) => Object.assign(new Error(code), { code });

const until = createUntil({ waitMs: WAIT_MS, stepMs: 10 });

const fakeUser = (n) =>
  crypto.createHash('sha256').update(`member-${n}`).digest('hex');

const load = async () => ({
  entry: await import(`${STATIC}chat-entry.js`),
  lists: await import(`${STATIC}chat-lists.js`),
  cache: await import(`${STATIC}account-cache.js`),
  shelf: await import(`${STATIC}account-states.js`),
  schema: await import(`${STATIC}storage-schema.js`),
  products: await import(`${STATIC}storage-products.js`),
  pages: await import(`${STATIC}query-pages.js`),
  keys: await import(`${STATIC}list-keys.js`),
});

const eventsOf = (user, after) => {
  const texts = user.texts();
  const periods = user.periods();
  const page = texts.slice(after, after + ACCOUNT_PAGE);
  const eventOf = (text, i) => {
    const seq = after + i + 1;
    return { seq, period: periods[seq - 1], text };
  };
  return page.map(eventOf);
};

const readerOf = (accounts, reads) => async (userId, after) => {
  reads.push(userId);
  const user = accounts.get(userId);
  if (user === undefined) throw coded('account/missing');
  const record = { seq: user.texts().length, head: user.state().head };
  return { record, events: eventsOf(user, after) };
};

const setup = async (t, tags) => {
  const lib = await build.load();
  const m = await load();
  const users = {};
  for (const tag of tags) users[tag] = await build.createUser(lib, tag);
  const all = Object.values(users);
  const accounts = new Map(all.map((user) => [user.userId, user]));
  const node = await createChatNode({ accounts });
  t.after(() => node.close());
  const reads = [];
  const read = readerOf(accounts, reads);
  return { m, entry: m.entry, users, node, reads, read };
};

const openStorage = async (ctx) => {
  const schema = ctx.m.schema.productSchema;
  const storage = await open({ memory: true, schema });
  for (const id of DATA_KEYS) await storage.keys.loadOrCreate(id, 'data', {});
  return storage;
};

const accountsOf = (ctx, storage, userId) => {
  const shelf = ctx.m.shelf.accountStates(storage);
  return ctx.m.cache.createAccountCache({
    read: ctx.read,
    load: shelf.load,
    save: shelf.save,
    onDamage: () => {},
    ownUserId: userId,
  });
};

const signerOf = (user, device) => async () => ({
  state: user.state(),
  deviceId: device.deviceId,
  signPrivate: device.keys.signPrivate,
});

const deviceOf = async (t, ctx, tag, label, extra = {}) => {
  const { reuse = null, wrap = (inner) => inner, ...rest } = extra;
  const user = ctx.users[tag];
  const device = user.devices[label];
  const { userId } = user;
  const { deviceId } = device;
  const isNew = reuse === null;
  const storage = isNew ? await openStorage(ctx) : reuse;
  const chats = ctx.node.apiFor(user, label);
  const client = { active: true, load: async () => {}, api: { chats } };
  const errors = [];
  const events = [];
  const lists = ctx.m.lists.createChatLists({
    storage: wrap(storage),
    broadcast: (event, data) => events.push({ event, data }),
    client: () => client,
    account: async () => ({ userId, deviceId }),
    signer: signerOf(user, device),
    files: FILES,
    report: (error) => errors.push(error),
    accounts: accountsOf(ctx, storage, userId),
    pairOf: (number) => user.pairOf(number),
    ...rest,
  });
  await lists.start();
  t.after(async () => {
    await lists.close();
    if (isNew) await storage.close();
  });
  return { lists, client, errors, events, user, device, storage };
};

const sign = (ctx, tag, chat, type, body, extra = {}) => {
  const user = ctx.users[tag];
  const device = user.devices[extra.label ?? 'a'];
  const options = {
    scope: chat,
    userId: user.userId,
    deviceId: device.deviceId,
    signPrivate: device.keys.signPrivate,
    type,
    opId: extra.opId,
    target: extra.target ?? '',
    seen: extra.seen ?? 0,
    blobs: extra.blobs ?? [],
    parts: extra.parts,
    body,
  };
  if (extra.key === undefined) return ctx.entry.createListEntry(options);
  return ctx.entry.sealListEntry({ ...options, key: extra.key });
};

const write = async (ctx, tag, chat, type, body, extra = {}) => {
  const made = await sign(ctx, tag, chat, type, body, extra);
  const result = await ctx.node.store(chat, made.text);
  assert.equal(result.code, '', `${type} by ${tag}`);
  return { opId: made.opId, seq: result.seq };
};

const text = (content) => ({ content, nick: 'n', timestamp: 1 });

const writeMany = async (ctx, tag, chat, prefix, count) => {
  for (let i = 0; i < count; i++) {
    await write(ctx, tag, chat, 'message', text(`${prefix}${i}`));
  }
};

const byUser = (a, b) => (a.userId < b.userId ? -1 : 1);

const as = (ctx, tag, role) => ({ userId: ctx.users[tag].userId, role });

const members = (prior, add, remove = []) => ({
  prior,
  add: add.toSorted(byUser),
  remove: remove.toSorted(),
});

const chatFor = async (ctx, tag, mode) => {
  const founder = ctx.users[tag].userId;
  const founding = { mode, writers: 'all', founder, salt: SALT };
  const id = await ctx.entry.chatIdOf(founding);
  return { chat: `chat:${mode}:${id}`, founding };
};

const found = async (ctx, tag, mode, roles = {}) => {
  const { chat, founding } = await chatFor(ctx, tag, mode);
  const others = Object.keys(roles).map((name) => as(ctx, name, roles[name]));
  const add = others.concat(as(ctx, tag, 'owner')).toSorted(byUser);
  const body = { prior: 0, add, remove: [], founding };
  const written = await write(ctx, tag, chat, 'members', body);
  return { chat, ...written };
};

const memberOf = (user) => {
  const state = user.state();
  return { userId: user.userId, number: state.number, public: state.public };
};

const giveKey = async (ctx, tag, chat, tags) => {
  const named = tags.map((name) => memberOf(ctx.users[name]));
  const made = await ctx.m.keys.makeChatKey(chat, named);
  await write(ctx, tag, chat, 'keys', made.body);
  return { commit: made.body.commit, material: made.key };
};

const everyone = (ctx, tags) =>
  tags.map((tag) => ctx.users[tag].userId).toSorted();

const roleOf = async (device, chat, userId) => {
  const member = await device.lists.peer.member(chat, userId);
  return member?.role ?? null;
};

const untilRole = (device, chat, userId, what, expected = 'member') => {
  const matches = async () => {
    const role = await roleOf(device, chat, userId);
    return role === expected;
  };
  return until(matches, what);
};

const isCalled = (ctx, method) => () =>
  ctx.node.calls.some((call) => call.method === method);

const gate = (node, method) => {
  let release = null;
  const closed = new Promise((resolve) => {
    release = resolve;
  });
  node.gates.set(method, closed);
  return () => {
    node.gates.delete(method);
    release();
  };
};

const loaded = async (device, chat, check) => {
  let page = null;
  try {
    await until(async () => {
      page = await device.lists.api.page({ chat });
      return check(page);
    }, `a page of ${chat}`);
  } catch (error) {
    const items = page?.items.map((i) => `${i.seq}:${i.type}:${i.code}`);
    const errors = device.errors.map((e) => e.code ?? e.message);
    console.log(JSON.stringify({ items, errors }));
    throw error;
  }
  return page;
};

const confirmedPage = (device, chat, seq, opId) => {
  const matches = (item) => item.opId === opId && item.status === 'confirmed';
  const ready = (page) => page.head.seq === seq && page.items.some(matches);
  return loaded(device, chat, ready);
};

const changesOf = (page) =>
  page.items
    .concat(page.related)
    .filter((item) => item.target !== '')
    .map((item) => `${item.type} ${item.userId}`);

test('forged changes do nothing, also with a later target', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  await ctx.users.alice.add('b');
  const { chat } = await found(ctx, 'alice', 'ordinary', { bob: 'member' });
  const original = await write(ctx, 'alice', chat, 'message', text('mine'));
  const target = original.opId;
  const forged = { content: 'forged', edited: 2 };
  await write(ctx, 'bob', chat, 'edit', forged, { target });
  await write(ctx, 'bob', chat, 'restore', { at: 3 }, { target });
  const own = { content: 'fixed', edited: 3 };
  await write(ctx, 'alice', chat, 'edit', own, { target });
  const device = await deviceOf(t, ctx, 'alice', 'a');
  const page = await loaded(device, chat, (p) => p.head.seq === 5);
  const { userId } = ctx.users.alice;
  assert.deepEqual(changesOf(page), [`edit ${userId}`]);
  const late = await deviceOf(t, ctx, 'alice', 'b');
  const newest = await late.lists.api.page({ chat, limit: 3 });
  const early = newest.items.concat(newest.related);
  assert.ok(early.every((item) => item.userId === userId));
  const isMessage = (item) => item.type === 'message';
  const full = await loaded(late, chat, (p) => p.items.some(isMessage));
  assert.deepEqual(changesOf(full), [`edit ${userId}`]);
});

test('members goes with the verified prior', async (t) => {
  const ctx = await setup(t, ['alice', 'bob', 'carol']);
  const { chat, founding } = await chatFor(ctx, 'alice', 'ordinary');
  const device = await deviceOf(t, ctx, 'alice', 'a');
  const { api } = device.lists;
  const leaders = [as(ctx, 'alice', 'owner'), as(ctx, 'bob', 'admin')];
  const add = leaders.toSorted(byUser);
  const founded = { add, remove: [], founding };
  await api.send({ chat, type: 'members', body: founded });
  await loaded(device, chat, (p) => p.items.some((i) => i.seq === 1));
  const added = members(1, [as(ctx, 'carol', 'member')]);
  const written = await write(ctx, 'bob', chat, 'members', added);
  await loaded(device, chat, (p) => p.head.seq === 2);
  const { seqOf } = device.lists.peer;
  assert.equal(await seqOf(chat, written.opId), 2);
  assert.equal(await seqOf(chat, 'A'.repeat(22)), null);
  assert.equal(await seqOf('chat:x', written.opId), null);
  const { carol, bob } = ctx.users;
  await untilRole(device, chat, carol.userId, 'carol in the roster');
  const removed = { add: [], remove: [carol.userId] };
  await api.send({ chat, type: 'members', body: removed });
  await loaded(device, chat, (p) => p.head.seq === 3);
  const appended = ctx.node.calls.filter((call) => call.method === 'append');
  const priorOf = (call) => ctx.entry.readEntry(call.args.ops[0]).body.prior;
  assert.deepEqual(appended.map(priorOf), [0, 2]);
  await untilRole(device, chat, carol.userId, 'carol off the roster', null);
  assert.equal(await roleOf(device, chat, bob.userId), 'admin');
  device.client.active = false;
  const offline = await api.members({ chat });
  const roles = offline.items.map((item) => item.role).sort();
  assert.deepEqual(roles, ['admin', 'owner']);
});

test('adding the inviter as a contact never opens a held group', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { chat } = await found(ctx, 'alice', 'ordinary', { bob: 'member' });
  await write(ctx, 'alice', chat, 'message', text('before acceptance'));
  let accepted = 0;
  let known = false;
  const requests = {
    acceptedOf: async () => accepted,
    isContact: async () => known,
  };
  const first = await deviceOf(t, ctx, 'bob', 'a', { requests });
  await first.lists.reconnected();
  const summary = async (lists) => (await lists.api.summary({})).items[0];
  assert.equal((await summary(first.lists)).waiting, true);
  known = true;
  await first.lists.requestsChanged();
  assert.equal((await summary(first.lists)).waiting, true);
  assert.deepEqual((await first.lists.api.page({ chat })).items, []);
  await first.lists.close();

  const reuse = first.storage;
  const { lists } = await deviceOf(t, ctx, 'bob', 'a', { reuse, requests });
  await lists.reconnected();
  const item = await summary(lists);
  assert.equal(item.waiting, true);
  assert.deepEqual((await lists.api.page({ chat })).items, []);
  accepted = item.since;
  await lists.requestsChanged();
  assert.equal(Boolean((await summary(lists)).waiting), false);
  await until(
    async () => (await lists.api.page({ chat })).items.length > 0,
    'accepted group page',
  );
});

test('leaving a request needs no group history', async (t) => {
  const ctx = await setup(t, ['alice', 'bob', 'carol']);
  const { chat } = await found(ctx, 'alice', 'ordinary');
  const bob = members(1, [as(ctx, 'bob', 'member')]);
  const added = await write(ctx, 'alice', chat, 'members', bob);
  const carol = members(added.seq, [as(ctx, 'carol', 'member')]);
  const last = await write(ctx, 'alice', chat, 'members', carol);
  const next = await found(ctx, 'carol', 'ordinary', { bob: 'member' });
  const requests = {
    acceptedOf: async () => 0,
    isContact: async () => false,
    limit: 1,
  };
  const device = await deviceOf(t, ctx, 'bob', 'a', { requests });
  await device.lists.reconnected();
  const { api } = device.lists;
  const listed = async () => (await api.summary({})).items.map((i) => i.chat);
  assert.deepEqual(await listed(), [chat]);
  assert.deepEqual((await api.page({ chat })).items, []);
  const left = members(last.seq, [], [ctx.users.carol.userId]);
  const moved = await write(ctx, 'alice', chat, 'members', left);
  const { userId } = ctx.users.bob;
  const body = { add: [], remove: [userId] };
  await api.send({ chat, type: 'members', body });
  const group = ctx.node.chats.get(chat);
  await until(() => !group.members.has(userId), 'the removal');
  const sent = ctx.node.calls.filter((call) => call.method === 'append');
  const prior = (call) => ctx.entry.readEntry(call.args.ops[0]).body.prior;
  assert.deepEqual(sent.map(prior), [last.seq, moved.seq]);
  assert.equal(isCalled(ctx, 'roster')(), false);
  assert.deepEqual((await api.page({ chat })).items, []);
  ctx.node.tellRemoved(chat, ctx.users.bob, 'a');
  const removed = async () => {
    const { items } = await api.summary({ chats: [chat] });
    return items[0]?.role === null;
  };
  await until(removed, 'no role');
  await api.forget({ chat });
  assert.deepEqual(await listed(), [next.chat]);
});

test('a founded chat has the own account as its owner', async (t) => {
  const ctx = await setup(t, ['alice']);
  const device = await deviceOf(t, ctx, 'alice', 'a');
  const { api } = device.lists;
  const { userId } = ctx.users.alice;
  const first = await api.found({ mode: 'closed', writers: 'all' });
  const second = await api.found({ mode: 'closed', writers: 'all' });
  assert.notEqual(first.chat, second.chat);
  await loaded(device, first.chat, (p) => p.head.seq === 1);
  const appended = ctx.node.calls.find((call) => call.method === 'append');
  const parsed = ctx.entry.readEntry(appended.args.ops[0]);
  const { founding } = parsed.body;
  assert.equal(founding.founder, userId);
  const id = await ctx.entry.chatIdOf(founding);
  assert.equal(first.chat, `chat:closed:${id}`);
  assert.deepEqual(parsed.body.add, [{ userId, role: 'owner' }]);
  assert.equal(await roleOf(device, first.chat, userId), 'owner');
  const feed = api.found({ mode: 'closed', writers: 'leaders' });
  await assert.rejects(feed, { code: 'chat/invalid' });
  const unknown = api.found({ mode: 'hosted', writers: 'all' });
  await assert.rejects(unknown, { code: 'chat/invalid' });
});

test('the roster is walked back, unknown authors asked', async (t) => {
  const ctx = await setup(t, ['alice', 'bob', 'dave']);
  const { chat } = await found(ctx, 'alice', 'ordinary', { dave: 'admin' });
  await writeMany(ctx, 'alice', chat, 'm', 60);
  const bob = members(1, [as(ctx, 'bob', 'member')]);
  await write(ctx, 'dave', chat, 'members', bob);
  await writeMany(ctx, 'alice', chat, 'n', 60);
  const device = await deviceOf(t, ctx, 'alice', 'a');
  await device.lists.api.page({ chat });
  await device.lists.reconnected();
  await untilRole(device, chat, ctx.users.bob.userId, 'bob in the roster');
  assert.ok(isCalled(ctx, 'roster')());
  assert.ok(ctx.reads.includes(ctx.users.dave.userId));
});

const summaryOf = (device, chat) =>
  device.events
    .filter((item) => item.event === 'chat/summary')
    .flatMap((item) => item.data.items)
    .filter((item) => item.chat === chat)
    .at(-1) ?? null;

test('a late summary cannot put a member back after leaving', async () => {
  const { createChatHeads, emptyHead } = await import(`${STATIC}chat-heads.js`);
  const chat = `chat:ordinary:${SALT}`;
  const device = { events: [] };
  const outbox = { priorAbout: () => '' };
  const current = { outbox, inflight: new Map() };
  const slow = Promise.withResolvers();
  const started = Promise.withResolvers();
  let head = { ...emptyHead(chat), seq: 2, role: 'member' };
  const heads = createChatHeads({
    readHead: async () => head,
    pendingOf: async () => [],
    pendingChanges: async () => [],
    broadcast: (event, data) => device.events.push({ event, data }),
    report: assert.fail,
    groupSummary: async (session, { role }) => {
      if (role !== null) {
        started.resolve();
        await slow.promise;
      }
      return { role };
    },
  });
  heads.tell(current, chat, [2]);
  await started.promise;
  head = { ...head, role: null, removed: true };
  heads.tell(current, chat);
  await flush();
  assert.equal(summaryOf(device, chat).role, null);
  slow.resolve();
  await flush();
  assert.equal(summaryOf(device, chat).role, null);
});

test('a newcomer added by a stranger is told its role', async (t) => {
  const ctx = await setup(t, ['alice', 'bob', 'carol']);
  const { chat } = await found(ctx, 'bob', 'ordinary');
  await writeMany(ctx, 'bob', chat, 'm', 60);
  const carol = members(1, [as(ctx, 'carol', 'member')]);
  const first = await write(ctx, 'bob', chat, 'members', carol);
  const alice = members(first.seq, [as(ctx, 'alice', 'member')]);
  const added = await write(ctx, 'bob', chat, 'members', alice);
  await write(ctx, 'bob', chat, 'message', text('welcome'));
  const release = gate(ctx.node, 'roster');
  const device = await deviceOf(t, ctx, 'alice', 'a');
  await device.lists.api.page({ chat });
  await until(isCalled(ctx, 'roster'), 'the walk of the roster');
  await pause(200);
  assert.equal(summaryOf(device, chat)?.role ?? null, null);
  release();
  const isMember = () => summaryOf(device, chat)?.role === 'member';
  await until(isMember, 'the role in a summary');
  const summary = summaryOf(device, chat);
  assert.equal(summary.by, ctx.users.bob.userId);
  assert.equal(summary.since, added.seq);
  assert.ok(summary.addedAt > 0);
  assert.equal(summary.members, 3);
});

test('a hint that leads nowhere is dropped', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { chat } = await found(ctx, 'alice', 'ordinary');
  const device = await deviceOf(t, ctx, 'alice', 'a');
  await loaded(device, chat, (p) => p.head.seq === 1);
  const stray = await write(ctx, 'alice', chat, 'message', text('x'));
  const kept = ctx.node.chats.get(chat);
  kept.roster = stray.seq;
  await device.lists.reconnected();
  kept.roster = 1;
  await pause(100);
  const bob = members(1, [as(ctx, 'bob', 'member')]);
  await write(ctx, 'alice', chat, 'members', bob);
  await device.lists.reconnected();
  const { userId } = ctx.users.bob;
  await untilRole(device, chat, userId, 'bob after the bad hint');
});

test('entries from before joining are marked', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { chat } = await found(ctx, 'bob', 'closed');
  const early = await giveKey(ctx, 'bob', chat, ['bob']);
  for (let i = 0; i < 3; i++) {
    const body = text(`old ${i}`);
    await write(ctx, 'bob', chat, 'message', body, { key: early });
  }
  const alice = members(1, [as(ctx, 'alice', 'member')]);
  await write(ctx, 'bob', chat, 'members', alice);
  const later = await giveKey(ctx, 'bob', chat, ['alice', 'bob']);
  await write(ctx, 'bob', chat, 'message', text('new'), { key: later });
  const device = await deviceOf(t, ctx, 'alice', 'a');
  await device.lists.reconnected();
  const isNew = (item) => item.body?.content === 'new';
  const page = await loaded(device, chat, (p) => p.items.some(isNew));
  const shown = page.items.filter((item) => item.type === 'message');
  const before = 'chat/before-joining';
  const codes = shown.map((item) => item.code);
  assert.deepEqual(codes, [before, before, before, '']);
  const finds = ctx.node.calls.filter((call) => call.method === 'find');
  const asked = finds.flatMap((call) => call.args.commits ?? []);
  assert.ok(!asked.includes(early.commit));
});

test('the name of a group stays after its admin leaves', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { chat } = await found(ctx, 'alice', 'ordinary', { bob: 'admin' });
  const about = await write(ctx, 'bob', chat, 'about', { name: 'Team' });
  const removed = members(1, [], [ctx.users.bob.userId]);
  await write(ctx, 'alice', chat, 'members', removed);
  const device = await deviceOf(t, ctx, 'alice', 'a');
  await device.lists.reconnected();
  await loaded(device, chat, (p) => p.head.seq === 3);
  let summary = null;
  await until(async () => {
    const reply = await device.lists.api.summary({ chats: [chat] });
    summary = reply.items[0];
    return summary?.about !== null && summary?.about !== undefined;
  }, 'the about');
  assert.equal(summary.about.name, 'Team');
  assert.equal(summary.about.op, about.opId);
  assert.equal(summary.members, 1);
  assert.equal(summary.role, 'owner');
  assert.equal(summary.by, ctx.users.alice.userId);
});

const priorIn = async (device, chat) => {
  const reply = await device.lists.api.summary({ chats: [chat] });
  return reply.items[0].prior;
};

const aboutOf = (name) => ({ chat: null, type: 'about', body: { name } });

const sendAbout = (device, chat, name, target = '') =>
  device.lists.api.send({ ...aboutOf(name), chat, target });

const failedAbouts = (page) =>
  page.items.filter(
    (item) => item.type === 'about' && item.status === 'failed',
  );

test('an about names the own one still waiting', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { chat } = await found(ctx, 'alice', 'ordinary', { bob: 'admin' });
  const device = await deviceOf(t, ctx, 'alice', 'a');
  await loaded(device, chat, (p) => p.head.seq === 1);
  assert.equal(await priorIn(device, chat), '');
  device.client.active = false;
  const first = await sendAbout(device, chat, 'One');
  assert.equal(await priorIn(device, chat), first.opId);
  const second = await sendAbout(device, chat, 'Two', first.opId);
  assert.equal(await priorIn(device, chat), second.opId);
  device.client.active = true;
  await device.lists.reconnected();
  await loaded(device, chat, (p) => p.head.seq === 3);
  const appended = ctx.node.calls.filter((call) => call.method === 'append');
  const texts = appended.flatMap((call) => call.args.ops);
  const opIds = texts.map((op) => ctx.entry.readEntry(op).header.opId);
  assert.deepEqual(opIds.slice(-2), [first.opId, second.opId]);
  await until(async () => {
    const reply = await device.lists.api.summary({ chats: [chat] });
    return reply.items[0].about?.name === 'Two';
  }, 'the newest about');
  assert.equal(await priorIn(device, chat), second.opId);
});

test('of two refused abouts only the newest is shown', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { chat } = await found(ctx, 'alice', 'ordinary', { bob: 'admin' });
  const device = await deviceOf(t, ctx, 'alice', 'a');
  await loaded(device, chat, (p) => p.head.seq === 1);
  device.client.active = false;
  const theirs = await write(ctx, 'bob', chat, 'about', { name: 'Theirs' });
  const first = await sendAbout(device, chat, 'One');
  const second = await sendAbout(device, chat, 'Two', first.opId);
  device.client.active = true;
  await device.lists.reconnected();
  const isShown = (p) =>
    failedAbouts(p).length === 1 &&
    p.items.every((item) => item.opId !== first.opId);
  const page = await loaded(device, chat, isShown);
  const [failed] = failedAbouts(page);
  assert.equal(failed.opId, second.opId);
  assert.equal(failed.code, 'entry/prior');
  assert.equal(failed.body.name, 'Two');
  await until(async () => {
    const reply = await device.lists.api.summary({ chats: [chat] });
    return reply.items[0].about?.name === 'Theirs';
  }, 'the about of the other leader');
  assert.equal(await priorIn(device, chat), theirs.opId);
  const third = await sendAbout(device, chat, 'Three', theirs.opId);
  const saved = await confirmedPage(device, chat, 3, third.opId);
  assert.equal(failedAbouts(saved).length, 0);
});

test('another text under an own id leaves a failed copy', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { chat } = await found(ctx, 'alice', 'ordinary', { bob: 'member' });
  const device = await deviceOf(t, ctx, 'alice', 'a');
  const { api } = device.lists;
  await loaded(device, chat, (p) => p.head.seq === 1);
  device.client.active = false;
  const { opId } = await api.send({ chat, type: 'message', body: text('A') });
  await write(ctx, 'bob', chat, 'message', text('B'), { opId });
  device.client.active = true;
  await device.lists.reconnected();
  const isFailed = (item) => item.code === 'chats/conflict';
  const page = await loaded(device, chat, (p) => p.items.some(isFailed));
  const failed = page.items.find(isFailed);
  const theirs = page.items.find((item) => item.opId === opId);
  assert.notEqual(failed.opId, opId);
  assert.equal(failed.body.content, 'A');
  assert.equal(failed.status, 'failed');
  assert.equal(theirs.body.content, 'B');
  assert.equal(await api.retry({ chat, opId: failed.opId }), true);
  const isSent = (item) => item.body?.content === 'A' && item.seq > 0;
  const sent = await loaded(device, chat, (p) => p.items.some(isSent));
  assert.equal(sent.items.find(isSent).opId, failed.opId);
  assert.equal(sent.items.filter(isFailed).length, 0);
});

test('an about sent again after a lost answer is stored', async (t) => {
  const ctx = await setup(t, ['alice']);
  const { chat } = await found(ctx, 'alice', 'ordinary');
  const device = await deviceOf(t, ctx, 'alice', 'a');
  await loaded(device, chat, (p) => p.head.seq === 1);
  const { chats } = device.client.api;
  const { append } = chats;
  let lost = 1;
  chats.append = async (args) => {
    const reply = await append(args);
    if (lost-- > 0) throw coded('sync/offline');
    return reply;
  };
  const sent = await sendAbout(device, chat, 'Once');
  await device.lists.reconnected();
  const page = await confirmedPage(device, chat, 2, sent.opId);
  assert.equal(failedAbouts(page).length, 0);
  assert.equal(await priorIn(device, chat), sent.opId);
});

test('a cancelled about leaves the next one naming its own', async (t) => {
  const ctx = await setup(t, ['alice']);
  const { chat } = await found(ctx, 'alice', 'ordinary');
  const device = await deviceOf(t, ctx, 'alice', 'a');
  await loaded(device, chat, (p) => p.head.seq === 1);
  device.client.active = false;
  const first = await sendAbout(device, chat, 'One');
  const second = await sendAbout(device, chat, 'Two', first.opId);
  await device.lists.api.cancel({ chat, opId: first.opId });
  assert.equal(await priorIn(device, chat), second.opId);
  device.client.active = true;
  await device.lists.reconnected();
  const page = await confirmedPage(device, chat, 2, second.opId);
  assert.equal(failedAbouts(page).length, 0);
  const [stored] = ctx.node.calls
    .filter((call) => call.method === 'append')
    .flatMap((call) => call.args.ops)
    .map((op) => ctx.entry.readEntry(op).header)
    .filter((header) => header.type === 'about');
  assert.equal(stored.opId, second.opId);
  assert.equal(stored.target, '');
});

test('two leaders who name a new chat at once', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { chat } = await found(ctx, 'alice', 'ordinary', { bob: 'admin' });
  const device = await deviceOf(t, ctx, 'alice', 'a');
  await loaded(device, chat, (p) => p.head.seq === 1);
  device.client.active = false;
  await write(ctx, 'bob', chat, 'about', { name: 'Bob names it' });
  const mine = await sendAbout(device, chat, 'Alice names it');
  device.client.active = true;
  await device.lists.reconnected();
  const page = await loaded(device, chat, (p) => failedAbouts(p).length === 1);
  const [failed] = failedAbouts(page);
  assert.equal(failed.opId, mine.opId);
  assert.equal(failed.code, 'entry/prior');
});

test('a load that began before forget writes nothing', async (t) => {
  const ctx = await setup(t, ['alice']);
  const { chat } = await found(ctx, 'alice', 'ordinary');
  await write(ctx, 'alice', chat, 'message', text('kept?'));
  const device = await deviceOf(t, ctx, 'alice', 'a');
  const release = gate(ctx.node, 'read');
  const loading = device.lists.api.page({ chat }).catch(() => null);
  await until(isCalled(ctx, 'read'), 'the read');
  await device.lists.api.forget({ chat });
  release();
  await loading;
  await pause(50);
  device.client.active = false;
  const after = await device.lists.api.page({ chat });
  assert.deepEqual(after.items, []);
  assert.equal(after.head.seq, 0);
});

test('calls that end after close or offline report nothing', async (t) => {
  const ctx = await setup(t, ['alice']);
  const { chat } = await found(ctx, 'alice', 'ordinary');
  const reset = coded('ECONNRESET');
  const endings = [
    { ending: 'close', error: null },
    { ending: 'close', error: reset },
    { ending: 'offline', error: reset },
  ];
  for (const method of ['read', 'append']) {
    for (const { ending, error } of endings) {
      const what = `${method} ${ending} ${error?.code ?? 'answered'}`;
      const device = await deviceOf(t, ctx, 'alice', 'a');
      const since = ctx.node.calls.length;
      let release = null;
      const held = new Promise((resolve, reject) => {
        release = () => (error ? reject(error) : resolve());
      });
      held.catch(() => {});
      ctx.node.gates.set(method, held);
      const isWaiting = () =>
        ctx.node.calls.slice(since).some((call) => call.method === method);
      await device.lists.api.send({ chat, type: 'message', body: text(what) });
      await until(isWaiting, `the ${what}`);
      if (ending === 'close') await device.lists.close();
      else device.client.active = false;
      ctx.node.gates.delete(method);
      release();
      await pause(50);
      assert.deepEqual(device.errors, [], what);
      await device.lists.close();
    }
  }
});

test('a roster walk that began before forget writes nothing', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { chat } = await found(ctx, 'bob', 'ordinary');
  await writeMany(ctx, 'bob', chat, 'm', 60);
  const alice = members(1, [as(ctx, 'alice', 'member')]);
  await write(ctx, 'bob', chat, 'members', alice);
  const release = gate(ctx.node, 'roster');
  const device = await deviceOf(t, ctx, 'alice', 'a');
  await device.lists.api.page({ chat });
  await until(isCalled(ctx, 'roster'), 'the walk of the roster');
  await device.lists.api.forget({ chat });
  release();
  await pause(500);
  for (const entity of ['chat-group', 'chat-member']) {
    const scope = `local:${entity}:${chat}`;
    const query = { entity, scope, limit: 8 };
    const page = await ctx.m.pages.queryPage(device.storage, query, {});
    assert.deepEqual(page.items, [], entity);
  }
});

const pictureOf = (key) => ({
  blob: 'a'.repeat(64),
  key,
  details: '',
  name: 'photo.webp',
  mime: 'image/webp',
  size: 3,
});

const copier = (copies, key) => {
  const fileOf = ({ name, mime, size }) => {
    const named = { blob: COPIED, key, details: '' };
    return { ...named, name, mime, size };
  };
  const copy = async (chat, file) => {
    copies.push(file);
    const { name, mime, size } = file;
    return { local: 'copy', name, mime, size };
  };
  const seal = async (chat, opId, given) => {
    const files = given.map(fileOf);
    return { files, blobs: [COPIED], parts: 1 };
  };
  const stage = async () => ({ blobs: [COPIED], parts: 1 });
  return { ...FILES, copy, seal, stage };
};

const photo = {
  local: 'photo',
  name: 'photo.webp',
  mime: 'image/webp',
  size: 3,
};

// Files as the node takes them: only into a chat it holds
const nodeFiles = (ctx, staged) => ({
  ...FILES,
  seal: async () => {
    const files = [{ ...pictureOf(''), blob: COPIED }];
    return { files, blobs: [COPIED], parts: 1 };
  },
  stage: async (chat) => {
    if (!ctx.node.chats.get(chat)?.founding) throw coded('chats/forbidden');
    staged.push(chat);
    return { blobs: [COPIED], parts: 1 };
  },
});

const callsFor = (ctx, chat) =>
  ctx.node.calls
    .filter((call) => call.args?.chat === chat)
    .map((call) => call.method);

const outcomesOf = (page) =>
  page.items.map((item) => `${item.type}:${item.status}:${item.code}`);

test('a new chat is shown at once while the node is slow', async (t) => {
  const ctx = await setup(t, ['alice']);
  const staged = [];
  const files = nodeFiles(ctx, staged);
  const device = await deviceOf(t, ctx, 'alice', 'a', { files });
  const { api } = device.lists;
  const { userId } = ctx.users.alice;
  const release = gate(ctx.node, 'append');
  const { chat } = await api.found({ mode: 'ordinary', writers: 'all' });
  const about = { chat, type: 'about', body: { name: 'Team' } };
  const { opId } = await api.send({ ...about, files: [photo] });
  await api.send({ chat, type: 'message', body: text('hello') });
  const page = await api.page({ chat });
  const types = page.items.map((item) => item.type);
  assert.deepEqual(types, ['members', 'about', 'message']);
  const pictures = await api.profiles({ chat, authors: [userId] });
  assert.deepEqual(pictures.items, []);
  await pause(100);
  assert.deepEqual(callsFor(ctx, chat), ['append']);
  assert.deepEqual(staged, []);
  release();
  const stored = await confirmedPage(device, chat, 3, opId);
  assert.deepEqual(staged, [chat]);
  assert.equal(stored.items.find((item) => item.type === 'about').code, '');
  assert.deepEqual(device.errors, []);
});

test('what waits behind a refused founding fails with it', async (t) => {
  const ctx = await setup(t, ['alice']);
  const staged = [];
  const files = nodeFiles(ctx, staged);
  const device = await deviceOf(t, ctx, 'alice', 'a', { files });
  const { api } = device.lists;
  const refused = Promise.reject(coded('chats/invalid'));
  refused.catch(() => {});
  ctx.node.gates.set('append', refused);
  const { chat } = await api.found({ mode: 'ordinary', writers: 'all' });
  await api.send({ chat, type: 'about', body: { name: 'T' }, files: [photo] });
  await api.send({ chat, type: 'message', body: text('hello') });
  const isFailed = (item) => item.status === 'failed';
  await loaded(device, chat, (p) => p.items.every(isFailed));
  const page = await api.page({ chat });
  assert.deepEqual(outcomesOf(page), [
    'members:failed:chats/invalid',
    'about:failed:chat/unfounded',
    'message:failed:chat/unfounded',
  ]);
  const founding = page.items[0];
  assert.equal(await api.cancel({ chat, opId: founding.opId }), false);
  assert.deepEqual(callsFor(ctx, chat), ['append']);
  assert.deepEqual(staged, []);
});

const photoOf = (blob) => ({ ...pictureOf(''), blob, mime: 'image/jpeg' });

const typesIn = (ctx, chat) =>
  ctx.node.calls
    .filter((call) => call.method === 'append' && call.args.chat === chat)
    .flatMap((call) => call.args.ops)
    .map((op) => ctx.entry.readEntry(op).header.type);

test('pictures of authors come from their newest profile', async (t) => {
  const ctx = await setup(t, ['alice', 'bob', 'carol']);
  const { chat } = await found(ctx, 'alice', 'ordinary', {
    bob: 'member',
    carol: 'member',
  });
  const profile = (blob) => {
    const body = { picture: photoOf(blob) };
    return write(ctx, 'bob', chat, 'profile', body, { blobs: [blob] });
  };
  await profile('1'.repeat(64));
  const newest = await profile('2'.repeat(64));
  const device = await deviceOf(t, ctx, 'alice', 'a');
  await device.lists.reconnected();
  const { api } = device.lists;
  const { bob, carol } = ctx.users;
  const authors = [bob.userId, carol.userId];
  const reply = await api.profiles({ chat, authors });
  assert.deepEqual(reply.items, [
    { userId: bob.userId, picture: photoOf('2'.repeat(64)), op: newest.opId },
  ]);
  const asked = () =>
    ctx.node.calls.filter((call) => call.method === 'authors').length;
  const before = asked();
  await api.profiles({ chat, authors });
  assert.equal(asked(), before);
  const later = await profile('3'.repeat(64));
  await device.lists.reconnected();
  const isTold = (item) =>
    item.event === 'chat/profiles' &&
    item.data.items.some((one) => one.op === later.opId);
  await until(() => device.events.some(isTold), 'the newer picture');
  const again = await api.profiles({ chat, authors });
  assert.equal(again.items[0].picture.blob, '3'.repeat(64));
  const summary = await api.summary({ chats: [chat] });
  assert.equal(summary.items[0].unread, 0);
});

test('the own picture follows an own message at once', async (t) => {
  const ctx = await setup(t, ['alice']);
  const { chat } = await found(ctx, 'alice', 'ordinary');
  const copies = [];
  const compared = [];
  const copied = copier(copies, '');
  let open = null;
  const copying = new Promise((resolve) => {
    open = resolve;
  });
  const files = {
    ...copied,
    copy: async (scope, file) => {
      await copying;
      return copied.copy(scope, file);
    },
    blobOf: async (scope, file) => {
      compared.push(file.blob);
      return file.blob === '6'.repeat(64) ? 'd'.repeat(64) : COPIED;
    },
    claim: async () => {},
  };
  const from = { chat: 'personal:x', operation: 'A'.repeat(22) };
  let own = { file: photoOf('5'.repeat(64)), from };
  let checks = 0;
  const ownProfile = async () => {
    checks++;
    return own;
  };
  const device = await deviceOf(t, ctx, 'alice', 'a', { files, ownProfile });
  await loaded(device, chat, (p) => p.head.seq === 1);
  const say = (content) =>
    device.lists.api.send({ chat, type: 'message', body: text(content) });
  const profilesIn = () =>
    typesIn(ctx, chat).filter((type) => type === 'profile').length;
  await say('first');
  const isSent = () => typesIn(ctx, chat).includes('message');
  await until(isSent, 'the message while the copy is slow');
  assert.equal(profilesIn(), 0);
  open();
  await until(() => profilesIn() === 1, 'the own profile');
  assert.deepEqual(typesIn(ctx, chat), ['message', 'profile']);
  assert.deepEqual(copies[0].from, from);
  await loaded(device, chat, (p) => p.head.seq === 3);
  await say('second');
  await until(() => compared.length === 1, 'the check of the same picture');
  await loaded(device, chat, (p) => p.head.seq === 4);
  assert.equal(profilesIn(), 1);
  own = { file: photoOf('6'.repeat(64)), from };
  await say('third');
  await until(() => profilesIn() === 2, 'the new picture');
  assert.deepEqual(typesIn(ctx, chat).slice(-2), ['message', 'profile']);
  await loaded(device, chat, (p) => p.head.seq === 6);
  own = { file: null, from: null };
  await say('fourth');
  await until(() => profilesIn() === 3, 'the removed picture');
  const appended = ctx.node.calls.filter((call) => call.method === 'append');
  const last = ctx.entry.readEntry(appended.at(-1).args.ops.at(-1));
  assert.deepEqual(last.body, { picture: null });
  assert.equal(copies.length, 2);
  await loaded(device, chat, (p) => p.head.seq === 8);
  own = null;
  await say('fifth');
  await until(() => checks === 5, 'the check of a local profile');
  await loaded(device, chat, (p) => p.head.seq === 9);
  assert.equal(profilesIn(), 3);
});

test('a kept picture goes again as a file of the new about', async (t) => {
  const ctx = await setup(t, ['alice']);
  const { chat } = await found(ctx, 'alice', 'ordinary');
  const picture = pictureOf('');
  const about = { name: 'Team', picture };
  const blobs = [picture.blob];
  const first = await write(ctx, 'alice', chat, 'about', about, { blobs });
  const copies = [];
  const files = copier(copies, '');
  const device = await deviceOf(t, ctx, 'alice', 'a', { files });
  const { api } = device.lists;
  await device.lists.reconnected();
  const isNamed = async () => {
    const reply = await api.summary({ chats: [chat] });
    return reply.items[0]?.about?.name === 'Team';
  };
  await until(isNamed, 'the about');
  const body = { name: 'Renamed', picture };
  await api.send({ chat, type: 'about', target: first.opId, body });
  const isRenamed = (item) => item.seq > 0 && item.body.name === 'Renamed';
  const page = await loaded(device, chat, (p) => p.items.some(isRenamed));
  assert.deepEqual(copies, [{ ...picture, operation: first.opId }]);
  assert.equal(page.items.find(isRenamed).body.picture.blob, COPIED);
});

test('a repaired about holds its kept picture again', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { chat } = await found(ctx, 'alice', 'closed');
  const key = await giveKey(ctx, 'alice', chat, ['alice']);
  const fileKey = 'A'.repeat(43);
  const picture = pictureOf(fileKey);
  const body = { name: 'Team', picture };
  const extra = { key, blobs: [picture.blob] };
  const about = await write(ctx, 'alice', chat, 'about', body, extra);
  const copies = [];
  const files = copier(copies, fileKey);
  const device = await deviceOf(t, ctx, 'alice', 'a', { files });
  await device.lists.reconnected();
  const isAbout = (item) => item.seq === about.seq;
  await loaded(device, chat, (p) => p.items.some(isAbout));
  const added = members(1, [as(ctx, 'bob', 'member')]);
  await write(ctx, 'alice', chat, 'members', added);
  await ctx.node.tellHead(chat, ctx.users.alice, 'a');
  await until(() => copies.length > 0, 'the repair');
  assert.deepEqual(copies, [{ ...picture, operation: about.opId }]);
});

test('a changed comment head is told to the tabs', async (t) => {
  const ctx = await setup(t, ['alice']);
  const { chat } = await found(ctx, 'alice', 'ordinary');
  const comments = `${chat}/${'c'.repeat(21)}A`;
  const head = { chat: comments, seq: 3, hash: '', period: 0, shown: 3 };
  ctx.node.comments.set(chat, [head]);
  const device = await deviceOf(t, ctx, 'alice', 'a');
  const isTold = (item) =>
    item.event === 'chat/changed' && item.data.chat === comments;
  await loaded(device, chat, (p) => p.head.seq === 1);
  await until(() => device.events.some(isTold), 'the comment head');
  const told = device.events.filter(isTold);
  assert.equal(told.at(-1).data.head.seq, 3);
  await write(ctx, 'alice', chat, 'message', text('more'));
  await ctx.node.tellHead(chat, ctx.users.alice, 'a');
  await loaded(device, chat, (p) => p.head.seq === 2);
  await pause(100);
  assert.equal(device.events.filter(isTold).length, told.length);
});

test('forget removes the files first, outside the locks', async (t) => {
  const ctx = await setup(t, ['alice']);
  const { chat } = await found(ctx, 'alice', 'ordinary');
  let release = null;
  let isBroken = true;
  const forgetFiles = async () => {
    if (isBroken) throw coded('crash');
    await new Promise((resolve) => {
      release = resolve;
    });
  };
  const files = { ...FILES, forget: forgetFiles };
  const device = await deviceOf(t, ctx, 'alice', 'a', { files });
  const { api } = device.lists;
  await loaded(device, chat, (p) => p.head.seq === 1);
  await assert.rejects(api.forget({ chat }));
  const copy = device.storage.entryCopy('chat-entry', chat);
  assert.equal((await copy.head()).seq, 1);
  isBroken = false;
  const forgetting = api.forget({ chat });
  await until(() => release !== null, 'the files forgotten');
  await write(ctx, 'alice', chat, 'message', text('meanwhile'));
  await ctx.node.tellHead(chat, ctx.users.alice, 'a');
  const isStored = async () => (await copy.head()).seq === 2;
  await until(isStored, 'a head learned while the files go');
  release();
  await forgetting;
  device.client.active = false;
  const after = await api.page({ chat });
  assert.deepEqual(after.items, []);
  assert.equal(after.head.seq, 0);
});

test('pins come from the node and stay offline', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  await ctx.users.alice.add('b');
  const { chat } = await found(ctx, 'bob', 'ordinary', { alice: 'member' });
  const old = await write(ctx, 'bob', chat, 'message', text('pinned'));
  await writeMany(ctx, 'bob', chat, 'm', 60);
  const target = old.opId;
  await write(ctx, 'bob', chat, 'pin', { at: 1 }, { target });
  const device = await deviceOf(t, ctx, 'alice', 'a');
  const { api } = device.lists;
  const contents = (reply) => reply.items.map((item) => item.body.content);
  const online = await api.pins({ chat });
  assert.deepEqual(contents(online), ['pinned']);
  assert.equal(online.next, 0);
  assert.equal(isCalled(ctx, 'read')(), false);
  device.client.active = false;
  assert.deepEqual(contents(await api.pins({ chat })), ['pinned']);
  device.client.active = true;
  await write(ctx, 'bob', chat, 'unpin', { at: 2 }, { target });
  assert.deepEqual((await api.pins({ chat })).items, []);
  device.client.active = false;
  assert.deepEqual((await api.pins({ chat })).items, []);
  const away = await deviceOf(t, ctx, 'alice', 'b');
  away.client.active = false;
  const none = await away.lists.api.pins({ chat });
  assert.deepEqual(none, { items: [], next: 0 });
});

test('a file refused for the clock fails alone with ECLOCK', async (t) => {
  const ctx = await setup(t, ['alice']);
  const { chat } = await found(ctx, 'alice', 'ordinary');
  let isWrong = true;
  const stage = async () => {
    if (isWrong) throw coded('ECLOCK');
    return { blobs: [], parts: 0 };
  };
  const files = { ...FILES, stage };
  const device = await deviceOf(t, ctx, 'alice', 'a', { files });
  const { api } = device.lists;
  await loaded(device, chat, (p) => p.head.seq === 1);
  const given = [{ local: 'one' }];
  const body = text('with a file');
  const message = { chat, type: 'message', body, files: given };
  const sent = await api.send(message);
  await api.send({ chat, type: 'message', body: text('plain') });
  const isPlain = (item) => item.body?.content === 'plain';
  await loaded(device, chat, (p) => p.items.some(isPlain));
  const isClock = (item) =>
    item.opId === sent.opId &&
    item.code === 'ECLOCK' &&
    item.status === 'failed';
  const isPending = (item) =>
    item.event === 'chat/changed' && item.data.pending.some(isClock);
  await until(() => device.events.some(isPending), 'ECLOCK in pending');
  isWrong = false;
  assert.equal(await api.retry({ chat, opId: sent.opId }), true);
  const isSent = (item) => item.opId === sent.opId && item.seq > 0;
  const page = await loaded(device, chat, (p) => p.items.some(isSent));
  const item = page.items.find(isSent);
  assert.equal(item.body.content, 'with a file');
});

const mortal = (storage) => {
  const state = { dead: false };
  const isKeys = (args) =>
    args[2]?.entity === 'chat-outbox' && args[1]?.type === 'keys';
  const noteSet = (args) => (done) => {
    if (isKeys(args)) state.dead = true;
    return done;
  };
  const wrapped = (target) =>
    new Proxy(target, {
      get: (object, name) => {
        const value = Reflect.get(object, name, object);
        if (typeof value !== 'function') return value;
        return (...args) => {
          if (state.dead) throw coded('test/crash');
          const result = value.apply(object, args);
          if (name === 'set') return result.then(noteSet(args));
          const isList = name === 'entryCopy' || name === 'entryLog';
          return isList ? wrapped(result) : result;
        };
      },
    });
  return { state, wrap: wrapped(storage) };
};

const keysOn = async (node, chat) => {
  const keys = new Map();
  const sealed = [];
  for (const entry of await node.entries(chat)) {
    const { header, body } = node.parsed(entry);
    if (header.type === 'keys') keys.set(body.commit, body.envelopes);
    else if (header.key !== '') sealed.push(header);
  }
  return { keys, sealed };
};

const accountsIn = (envelopes) => envelopes.map((item) => item[0]);

test('a crash after a key is queued leaves no member out', async (t) => {
  const tags = ['alice', 'bob', 'carol'];
  const ctx = await setup(t, tags);
  const roles = { bob: 'member', carol: 'member' };
  const { chat } = await found(ctx, 'alice', 'closed', roles);
  const storage = await openStorage(ctx);
  t.after(() => storage.close());
  const dying = mortal(storage);
  const wrap = () => dying.wrap;
  const first = await deviceOf(t, ctx, 'alice', 'a', { reuse: storage, wrap });
  await first.lists.api.page({ chat });
  const message = { chat, type: 'message', body: text('after') };
  await first.lists.api.send(message);
  await until(() => dying.state.dead, 'a crash after the key');
  await first.lists.close();
  const again = await deviceOf(t, ctx, 'alice', 'a', { reuse: storage });
  await again.lists.reconnected();
  const isSealed = async () => {
    const { sealed } = await keysOn(ctx.node, chat);
    return sealed.length > 0;
  };
  await until(isSealed, 'the message after a crash');
  const { keys, sealed } = await keysOn(ctx.node, chat);
  for (const header of sealed) {
    const used = keys.get(header.key);
    assert.deepEqual(accountsIn(used), everyone(ctx, tags));
  }
});

const answers = (device) =>
  Promise.race([
    device.lists.api.summary({}).then(() => true),
    pause(2000).then(() => false),
  ]);

test('keys, a reconnect, heads and own messages at once', async (t) => {
  const ROUNDS = 8;
  const tags = ['alice', 'bob', 'carol'];
  const ctx = await setup(t, tags);
  const roles = { bob: 'member', carol: 'member' };
  const { chat } = await found(ctx, 'alice', 'closed', roles);
  const key = await giveKey(ctx, 'bob', chat, tags);
  const device = await deviceOf(t, ctx, 'alice', 'a');
  const { api } = device.lists;
  await api.page({ chat });
  const { alice, bob } = ctx.users;
  const theirs = [];
  const own = [];
  for (let round = 0; round < ROUNDS; round++) {
    const write3 = async () => {
      for (let i = 0; i < 3; i++) {
        const body = text(`bob ${round} ${i}`);
        theirs.push(await write(ctx, 'bob', chat, 'message', body, { key }));
        await ctx.node.tellHead(chat, alice, 'a');
      }
    };
    const send = async () => {
      const body = text(`own ${round}`);
      own.push(await api.send({ chat, type: 'message', body }));
    };
    const moved = device.lists.accountMoved(bob.userId, bob.state().head);
    await Promise.all([moved, write3(), send(), device.lists.reconnected()]);
    assert.equal(await answers(device), true, `an answer in round ${round}`);
  }
  const copy = device.storage.entryCopy('chat-entry', chat);
  const isIn = async (item) => {
    const stored = await copy.find(item.opId);
    return stored !== null;
  };
  const isAllIn = async () => {
    for (const item of theirs.concat(own)) {
      const isThere = await isIn(item);
      if (!isThere) return false;
    }
    const newest = (await ctx.node.entries(chat)).at(-1).seq;
    return (await copy.head()).seq === newest;
  };
  await until(isAllIn, 'every entry in the copy', MEASURE_MS);
  const { keys, sealed } = await keysOn(ctx.node, chat);
  const ownSealed = sealed.filter((header) => header.userId === alice.userId);
  assert.equal(ownSealed.length, ROUNDS);
  for (const header of ownSealed) {
    const used = keys.get(header.key);
    assert.deepEqual(accountsIn(used), everyone(ctx, tags));
  }
});

test('a member key that changes while a key is written', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { bob } = ctx.users;
  await bob.add('b');
  const { chat } = await found(ctx, 'alice', 'closed', { bob: 'member' });
  const device = await deviceOf(t, ctx, 'alice', 'a');
  const { api } = device.lists;
  await api.page({ chat });
  const release = gate(ctx.node, 'append');
  const body = text('during a key');
  const first = await api.send({ chat, type: 'message', body });
  await until(isCalled(ctx, 'append'), 'an append of the key');
  const before = bob.state().number;
  await bob.remove('b');
  assert.ok(bob.state().number > before);
  release();
  const isStored = async () => {
    const { sealed } = await keysOn(ctx.node, chat);
    return sealed.some((header) => header.opId === first.opId);
  };
  await until(isStored, 'the message after the key');
  const { keys, sealed } = await keysOn(ctx.node, chat);
  const header = sealed.find((item) => item.opId === first.opId);
  const used = keys.get(header.key);
  const named = used.find((item) => item[0] === bob.userId);
  assert.equal(named[1], bob.state().number);
  const isFailed = (item) =>
    item.event === 'chat/changed' &&
    item.data.pending.some((one) => one.status === 'failed');
  assert.equal(device.events.some(isFailed), false);
});

const statesOf = async (ctx, device, chat, targets) => {
  const products = ctx.m.products.storageProducts(device.storage);
  const scope = `local:chat-state:${chat}`;
  const states = [];
  for (const target of targets) {
    const row = await products.read(target, { entity: 'chat-state', scope });
    if (row !== null) states.push(row.data);
  }
  return states;
};

const dueNow = async (ctx, device) => {
  const products = ctx.m.products.storageProducts(device.storage);
  const { productRecord } = ctx.m.schema;
  const page = await device.storage.query({ entity: 'erase-due', limit: 16 });
  const rows = page.items.map(productRecord).filter((row) => row !== null);
  for (const row of rows) {
    const data = { ...row.data, due: 1 };
    await products.set('erase-due', row.scope, row.id, data);
  }
  return rows.length;
};

test('deleted content leaves the copy after a restart', async (t) => {
  const ctx = await setup(t, ['alice']);
  const { chat } = await found(ctx, 'alice', 'ordinary');
  const gone = await write(ctx, 'alice', chat, 'message', text('secret'));
  const target = gone.opId;
  await write(ctx, 'alice', chat, 'delete', { at: 1 }, { target });
  const device = await deviceOf(t, ctx, 'alice', 'a');
  await loaded(device, chat, (p) => p.head.seq === 3);
  assert.equal(await dueNow(ctx, device), 1);
  await device.lists.restart();
  device.client.active = false;
  await until(async () => {
    const page = await device.lists.api.page({ chat });
    const item = page.items.find((one) => one.opId === target);
    return item === undefined || item.body === null;
  }, 'the erasure');
  const left = await device.storage.query({ entity: 'erase-due', limit: 16 });
  assert.equal(left.items.length, 0);
});

test('the roster of 1,000 members after 1,000 changes', async (t) => {
  const ctx = await setup(t, ['alice']);
  const { chat, seq } = await found(ctx, 'alice', 'ordinary');
  let prior = seq;
  for (let i = 0; i < 1000; i++) {
    const add = [{ userId: fakeUser(i), role: 'member' }];
    const body = members(prior, add);
    const written = await write(ctx, 'alice', chat, 'members', body);
    prior = written.seq;
  }
  const device = await deviceOf(t, ctx, 'alice', 'a');
  const before = ctx.node.calls.length;
  const applied = Promise.withResolvers();
  device.storage.on('change', ({ entity, delta }) => {
    if (entity === 'chat-group' && delta?.roster === prior) applied.resolve();
  });
  await device.lists.api.page({ chat });
  await device.lists.reconnected();
  await applied.promise;
  assert.equal(await roleOf(device, chat, fakeUser(999)), 'member');
  const calls = ctx.node.calls.slice(before);
  const rosterCalls = calls.filter((call) => call.method === 'roster').length;
  const reads = calls.filter((call) => call.method === 'read').length;
  t.diagnostic(`with ${rosterCalls} roster and ${reads} read requests`);
  assert.ok(rosterCalls <= 20);
});

const appended = async (ctx, chat, made) => {
  const kept = ctx.node.chats.get(chat);
  kept.shown++;
  const content = { op: made.text, shown: kept.shown };
  const item = { operation: made.opId, content };
  const { entries } = await kept.log.append([item]);
  return entries[0].seq;
};

test('entries count by the rights their device still has', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { alice } = ctx.users;
  await alice.add('b');
  await alice.add('c');
  const { chat } = await found(ctx, 'alice', 'ordinary', { bob: 'member' });
  const sent = (label, content) =>
    sign(ctx, 'alice', chat, 'message', text(content), { label });
  const late = await sent('b', 'late');
  const recent = await sent('c', 'recent');
  await alice.remove('b', Date.now() - 2 * HOUR_MS);
  await alice.remove('c', Date.now() + HOUR_MS);
  await appended(ctx, chat, late);
  await appended(ctx, chat, recent);
  const refused = await ctx.node.store(chat, recent.text);
  assert.equal(refused.code, 'entry/denied');
  const device = await deviceOf(t, ctx, 'alice', 'a');
  const page = await loaded(device, chat, (p) => p.head.seq === 3);
  const shown = page.items.filter((item) => item.type === 'message');
  const opIds = shown.map((item) => item.opId);
  assert.deepEqual(opIds, [recent.opId]);
});

const workerTimer = (timer) =>
  new Proxy(timer, {
    apply(start, receiver, args) {
      if (receiver !== undefined && receiver !== globalThis) {
        throw new TypeError('Illegal invocation');
      }
      return start(...args);
    },
  });

for (const author of ['alice', 'bob']) {
  test(`a delayed delete of ${author}'s message wakes up`, async (t) => {
    const ctx = await setup(t, ['alice', 'bob']);
    const { chat } = await found(ctx, 'alice', 'ordinary', { bob: 'member' });
    const message = await write(ctx, author, chat, 'message', text('x'));
    const target = message.opId;
    stubProperty(t, globalThis, 'setTimeout', workerTimer(setTimeout));
    stubProperty(t, globalThis, 'clearTimeout', workerTimer(clearTimeout));
    const owner = await deviceOf(t, ctx, 'alice', 'a');
    const member = await deviceOf(t, ctx, 'bob', 'a');
    await owner.lists.reconnected();
    await member.lists.reconnected();
    const body = { at: Date.now() };
    const change = { chat, type: 'delete', target, body, delay: 100 };
    const { opId } = await owner.lists.api.send(change);
    await until(() => owner.errors.length || isCalled(ctx, 'append')(), 'wake');
    assert.deepEqual(owner.errors, []);
    assert.ok(Date.now() >= body.at + change.delay);
    const sent = await confirmedPage(owner, chat, 3, opId);
    const marks = sent.items.filter((item) => item.opId === opId);
    assert.deepEqual(
      marks.map((item) => item.status),
      ['confirmed'],
    );
    const page = await confirmedPage(member, chat, 3, opId);
    assert.deepEqual(changesOf(page), [`delete ${ctx.users.alice.userId}`]);
  });
}

test('a delete by another counts for owners and admins only', async (t) => {
  const ctx = await setup(t, ['alice', 'bob', 'carol']);
  const roles = { bob: 'member', carol: 'admin' };
  const { chat } = await found(ctx, 'alice', 'ordinary', roles);
  const first = await write(ctx, 'alice', chat, 'message', text('one'));
  const second = await write(ctx, 'alice', chat, 'message', text('two'));
  const at = { at: 1 };
  await write(ctx, 'bob', chat, 'delete', at, { target: first.opId });
  await write(ctx, 'carol', chat, 'delete', at, { target: second.opId });
  const device = await deviceOf(t, ctx, 'alice', 'a');
  const page = await loaded(device, chat, (p) => p.head.seq === 5);
  const all = page.items.concat(page.related);
  const deletes = all.filter((item) => item.type === 'delete');
  const authors = deletes.map((item) => item.userId);
  assert.deepEqual(authors, [ctx.users.carol.userId]);
  const targets = [first.opId, second.opId];
  const states = await statesOf(ctx, device, chat, targets);
  const deleted = states.filter((state) => state.deleted > 0);
  const named = deleted.map((state) => state.target);
  assert.deepEqual(named, [second.opId]);
  assert.equal(await dueNow(ctx, device), 1);
});

test('a delete the device cannot judge is shown, not erased', async (t) => {
  const ctx = await setup(t, ['alice', 'carol']);
  const { chat } = await found(ctx, 'alice', 'open');
  const own = await write(ctx, 'alice', chat, 'message', text('kept'));
  const at = { at: 1 };
  await write(ctx, 'carol', chat, 'delete', at, { target: own.opId });
  const device = await deviceOf(t, ctx, 'alice', 'a');
  await loaded(device, chat, (p) => p.head.seq === 3);
  const states = await statesOf(ctx, device, chat, [own.opId]);
  const state = states[0];
  assert.ok(state.deleted > 0);
  assert.equal(state.due, 0);
  assert.equal(await dueNow(ctx, device), 0);
});

const peerItemOf = (ctx, offer) => {
  const { header } = ctx.entry.readEntry(offer.text);
  const { scope: chat, type, target, userId } = header;
  return { chat, opId: offer.opId, type, target, userId, text: offer.text };
};

const linked = async (t, ctx, tag, extra) => {
  const { createChatPeers } = await import(`${STATIC}chat-peers.js`);
  const frames = [];
  let peers = null;
  const direct = (item) => peers.direct(item);
  const device = await deviceOf(t, ctx, tag, 'a', { direct, ...extra });
  const { lists, errors } = device;
  peers = createChatPeers({
    local: lists.local,
    peerDevice: async (userId) => ({ userId, kind: 'full' }),
    isBlocked: async () => false,
    lists: lists.peer,
    send: (to, data) => frames.push(JSON.parse(data)),
    report: (error) => errors.push(error),
  });
  t.after(peers.close);
  const take = (other, frame) => {
    const from = other.device.deviceId;
    return peers.frame({ from, text: JSON.stringify(frame) });
  };
  return { ...device, peers, take, frames };
};

const directPair = async (t, extra) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const chat = `direct:${everyone(ctx, ['alice', 'bob']).join('_')}`;
  const a = await linked(t, ctx, 'alice', extra);
  const b = await linked(t, ctx, 'bob', extra);
  await a.peers.devices({ devices: [b.lists.local()] });
  await b.peers.devices({ devices: [a.lists.local()] });
  const send = async (type, body, target = '') => {
    const sent = await a.lists.api.send({ chat, type, body, target });
    const matches = ({ t, entry }) =>
      t === 'direct' && entry && JSON.parse(entry).opId === sent.opId;
    await until(() => a.frames.some(matches), 'the direct entry');
    return { ...sent, frame: a.frames.find(matches) };
  };
  const items = async (device) => {
    const page = await device.lists.api.page({ chat });
    return page.items;
  };
  return { ctx, chat, a, b, send, items };
};

const oneNotice = async (t, device, chat, opId) => {
  const { MessageNotices } = await import(`${STATIC}message-notice.js`);
  const posted = [];
  const active = { postMessage: ({ message }) => posted.push(message) };
  const serviceWorker = { ready: Promise.resolve({ active }) };
  stubProperty(t, globalThis, 'navigator', { serviceWorker });
  stubProperty(t, globalThis, 'document', { hidden: true });
  stubProperty(t, globalThis, 'Notification', { permission: 'granted' });
  const notices = new MessageNotices({
    me: () => device.user.userId,
    preferences: () => ({ notifyDirect: true }),
    names: { nick: () => 'alice' },
  });
  notices.listed();
  await until(() => summaryOf(device, chat)?.last?.opId === opId, 'summary');
  let before;
  for (const { event, data } of device.events) {
    if (event !== 'chat/summary') continue;
    for (const item of data.items) {
      if (item.chat !== chat) continue;
      notices.update(before, item);
      before = item;
    }
  }
  await flush();
  assert.deepEqual(posted, [opId]);
  assert.equal(before.unread, 1);
};

test('the link delivers offline and both copies survive restart', async (t) => {
  const { ctx, chat, a, b, send, items } = await directPair(t);
  a.client.active = false;
  b.client.active = false;
  const { frame, opId } = await send('message', text('offline'));
  assert.equal(await b.take(a, frame), true);
  const ack = b.frames.at(-1);
  assert.deepEqual(ack.ops, [JSON.parse(frame.keys).opId, opId]);
  await a.take(b, ack);
  assert.equal((await items(a))[0].delivered, true);
  assert.equal((await items(b))[0].body.content, 'offline');
  assert.equal(ctx.node.calls.length, 0);
  await b.lists.restart();
  await a.lists.restart();
  assert.equal((await items(a))[0].delivered, true);
  await b.take(a, { t: 'offer', round: 1, items: [], last: true });
  const before = await items(b);
  assert.equal(before.length, 1);
  assert.equal(before[0].status, 'unconfirmed');
  assert.equal(before[0].body.content, 'offline');
  a.client.active = true;
  await a.lists.reconnected();
  await loaded(a, chat, (p) => p.items[0]?.seq > 0);
  b.client.active = true;
  const after = await loaded(b, chat, (p) => p.items[0]?.seq > 0);
  assert.equal(after.items.length, 1);
  assert.equal(after.items[0].opId, opId);
  assert.equal(after.items[0].status, 'confirmed');
  assert.equal(after.items[0].body.content, 'offline');
  assert.equal(after.head.shown, 1);
  await oneNotice(t, b, chat, opId);
  assert.equal((await items(a))[0].delivered, true);
  assert.deepEqual(a.errors.concat(b.errors), []);
});

test('the contact read mark retires only covered receipts', async (t) => {
  const { ctx, chat, a, b, send } = await directPair(t);
  const first = await send('message', text('read'));
  const second = await send('message', text('unread'));
  const page = await loaded(a, chat, (page) =>
    page.items.some((item) => item.opId === second.opId && item.seq > 0),
  );
  const seq = page.items.find((item) => item.opId === first.opId).seq;
  const scope = `local:delivered:${a.user.userId}:${chat}`;
  const receipt = (opId) => {
    const id = ctx.m.schema.productId('chat-outbox', scope, opId);
    return a.storage.metadata(id);
  };
  const ops = [first.opId, second.opId];
  await a.lists.peer.delivered(chat, ops);
  assert.ok(await receipt(first.opId));
  ctx.node.tellMark(chat, a.user, 'a', a.user.userId, seq);
  await until(() => summaryOf(a, chat)?.read.seq === seq, 'own mark');
  assert.ok(await receipt(first.opId));
  ctx.node.tellMark(chat, a.user, 'a', b.user.userId, seq);
  const gone = async () => {
    const value = await receipt(first.opId);
    return value === null;
  };
  await until(gone, 'retire receipt');
  await a.lists.peer.delivered(chat, ops);
  assert.equal(await receipt(first.opId), null);
  assert.ok(await receipt(second.opId));
  assert.deepEqual(a.errors, []);
});

test('a file opens from the direct copy before confirmation', async (t) => {
  const { ctx, chat, a, b, send } = await directPair(t);
  a.client.active = false;
  b.client.active = false;
  const key = new Uint8Array(32).fill(7);
  const file = pictureOf(Buffer.from(key).toString('base64url'));
  const body = { ...text('offline'), files: [file] };
  const { frame, opId } = await send('message', body);
  assert.equal(await a.lists.fileKeyOf(chat, opId, file.blob), null);
  assert.equal(await b.take(a, frame), true);
  const keyOf = (blob) => b.lists.fileKeyOf(chat, opId, blob);
  assert.deepEqual(await keyOf(file.blob), key);
  assert.equal(await keyOf(COPIED), null);
  await b.lists.restart();
  assert.deepEqual(await keyOf(file.blob), key);
  assert.equal(ctx.node.calls.length, 0);
  await a.lists.api.cancel({ chat, opId });
  await until(() => a.frames.at(-1).cancel === opId, 'withdrawal');
  await b.take(a, a.frames.at(-1));
  assert.equal(await keyOf(file.blob), null);
});

test('a new link recovers a lost receipt after restart', async (t) => {
  const { a, b, send, items } = await directPair(t);
  a.client.active = false;
  b.client.active = false;
  const { frame, opId } = await send('message', text('again'));
  await b.take(a, frame);
  for (const device of [a, b]) {
    await device.peers.devices({ devices: [] });
    await device.lists.restart();
  }
  await a.peers.devices({ devices: [b.lists.local()] });
  await b.peers.devices({ devices: [a.lists.local()] });
  await a.take(b, { t: 'hello' });
  const offer = () => a.frames.find((item) => item.last);
  await until(offer, 'the new offer');
  await b.take(a, offer());
  const ack = b.frames.at(-1);
  assert.ok(ack.ops.includes(opId));
  await a.take(b, ack);
  assert.equal((await items(a))[0].delivered, true);
  assert.equal((await items(b)).length, 1);
  assert.deepEqual(a.errors.concat(b.errors), []);
});

test('cancelling withdraws only the named direct entry', async (t) => {
  const { chat, a, b, send, items } = await directPair(t);
  a.client.active = false;
  b.client.active = false;
  const first = await send('message', text('keep'));
  const second = await send('message', text('cancel'));
  await b.take(a, first.frame);
  await b.take(a, second.frame);
  await a.take(b, b.frames.at(-1));
  assert.equal((await items(b)).length, 2);
  const { opId } = second;
  assert.equal(await a.lists.api.cancel({ chat, opId }), true);
  await until(() => a.frames.at(-1).cancel === opId, 'withdrawal');
  await b.take(a, a.frames.at(-1));
  const ids = (await items(b)).map((item) => item.opId);
  assert.deepEqual(ids, [first.opId]);
  assert.deepEqual(a.errors.concat(b.errors), []);
});

test('a silent link lets the node finish before the receipt', async (t) => {
  const { ctx, chat, a, b, send, items } = await directPair(t);
  const { frame, opId } = await send('message', text('stored'));
  const stored = await loaded(a, chat, (p) => p.items[0]?.seq > 0);
  assert.ok(!stored.items[0].delivered);
  const entries = await ctx.node.entries(chat);
  const storedOps = entries.map((e) => e.content.op);
  assert.deepEqual(storedOps, [frame.keys, frame.entry]);
  await loaded(b, chat, (p) => p.items[0]?.seq > 0);
  const changes = () => b.events.filter((e) => e.event === 'chat/changed');
  const count = changes().length;
  await b.take(a, frame);
  await b.take(a, frame);
  assert.equal(changes().length, count);
  const ids = (await items(b)).map((i) => i.opId);
  assert.deepEqual(ids, [opId]);
  await oneNotice(t, b, chat, opId);
  await a.take(b, b.frames.at(-1));
  await a.lists.restart();
  a.client.active = false;
  const confirmed = await items(a);
  assert.equal(confirmed[0].status, 'confirmed');
  assert.equal(confirmed[0].delivered, true);
  assert.deepEqual(a.errors.concat(b.errors), []);
});

test('a stored edit waits for its target from the link', async (t) => {
  const { ctx, chat, a, b, send } = await directPair(t);
  const { ChatWindow } = await import(`${STATIC}chat-window.js`);
  a.client.active = false;
  const { frame, opId } = await send('message', text('first'));
  const edit = await send('edit', { content: 'changed', edited: 2 }, opId);
  for (const entry of [frame.keys, edit.frame.entry]) {
    const result = await ctx.node.store(chat, entry);
    assert.equal(result.status, 'stored');
  }
  const window = new ChatWindow({ api: b.lists.api, scope: chat });
  await window.newest();
  assert.equal(window.get(opId), null);
  b.client.active = false;
  await b.take(a, frame);
  const received = () =>
    b.events.find(({ event, data }) => {
      if (event !== 'chat/changed') return false;
      return data.pending.some((item) => item.opId === opId);
    });
  await until(received, 'the target');
  await window.apply(received().data);
  assert.equal(window.get(opId).content, 'changed');
  await b.lists.restart();
  await window.newest();
  assert.equal(window.get(opId).content, 'changed');
  assert.deepEqual(a.errors.concat(b.errors), []);
});

test('a direct edit waits for its target from the node', async (t) => {
  const { chat, a, b, send, items } = await directPair(t);
  const { ChatWindow } = await import(`${STATIC}chat-window.js`);
  const { opId } = await send('message', text('first'));
  await loaded(a, chat, (p) => p.items[0]?.seq > 0);
  a.client.active = false;
  b.client.active = false;
  const edit = await send('edit', { content: 'edited', edited: 2 }, opId);
  await b.take(a, edit.frame);
  assert.deepEqual(await items(b), []);
  await b.lists.restart();
  b.client.active = true;
  const page = await loaded(b, chat, (p) => p.items.length === 2);
  assert.equal(ChatWindow.of(chat, page.items).get(opId).content, 'edited');
  const react = await send('react', { reactions: ['like'] }, opId);
  const choices = [{ label: 'first', occurrence: 1 }];
  const vote = await send('vote', { choices }, opId);
  for (const one of [react, vote]) await b.take(a, one.frame);
  const view = ChatWindow.of(chat, await items(b));
  assert.equal([...view.keys('reaction')].length, 1);
  assert.equal([...view.keys('vote')].length, 1);
  const removed = await send('delete', { at: 4 }, opId);
  await b.take(a, removed.frame);
  assert.equal(ChatWindow.of(chat, await items(b)).get(opId).deleted, 4);
  a.client.active = true;
  await a.lists.reconnected();
  const done = (p) => p.items.filter((i) => i.seq > 0).length === 5;
  const final = await loaded(b, chat, done);
  assert.equal(final.items.length, 5);
  assert.equal(ChatWindow.of(chat, final.items).get(opId).deleted, 4);
  assert.deepEqual(a.errors.concat(b.errors), []);
});

test('own devices show what the other wrote before the node', async (t) => {
  const ctx = await setup(t, ['alice']);
  await ctx.users.alice.add('b');
  const { chat } = await found(ctx, 'alice', 'open');
  const a = await deviceOf(t, ctx, 'alice', 'a');
  const b = await deviceOf(t, ctx, 'alice', 'b');
  a.client.active = false;
  const body = text('without the node');
  const { opId } = await a.lists.api.send({ chat, type: 'message', body });
  const offered = async () => a.lists.peer.offers();
  await until(async () => (await offered()).length === 1, 'sealed');
  const offers = await offered();
  const items = offers.map((offer) => peerItemOf(ctx, offer));
  await b.lists.peer.keep(a.device.deviceId, items);
  const shownBy = async (device) => {
    const page = await device.lists.api.page({ chat });
    return page.items.filter((item) => item.opId === opId);
  };
  const unconfirmed = await shownBy(b);
  const seen = unconfirmed.map((item) => [item.status, item.body.content]);
  assert.deepEqual(seen, [['unconfirmed', 'without the node']]);
  a.client.active = true;
  await a.lists.reconnected();
  await until(async () => (await offered()).length === 0, 'sent');
  const isConfirmed = async () => {
    const shown = await shownBy(b);
    return shown.length === 1 && shown[0].status === 'confirmed';
  };
  await until(isConfirmed, 'the entry of the node');
  await b.lists.peer.keep(a.device.deviceId, items);
  assert.equal((await shownBy(b)).length, 1);
});

test('a restart after a sign-in subscribes again', async (t) => {
  const ctx = await setup(t, ['alice']);
  const device = await deviceOf(t, ctx, 'alice', 'a');
  const subscribed = () =>
    ctx.node.calls.filter((call) => call.method === 'subscribe').length;
  assert.equal(subscribed(), 0);
  await device.lists.restart();
  assert.equal(subscribed(), 1);
  assert.deepEqual(device.errors, []);
});

const foundOpen = async (ctx, tag, writers) => {
  const founder = ctx.users[tag].userId;
  const founding = { mode: 'open', writers, founder, salt: SALT };
  const id = await ctx.entry.chatIdOf(founding);
  const chat = `chat:open:${id}`;
  const add = [as(ctx, tag, 'owner')];
  const body = { prior: 0, add, remove: [], founding };
  await write(ctx, tag, chat, 'members', body);
  return chat;
};

const followingOf = (chats) => ({
  page: async () => ({ chats: [...chats], next: null }),
  has: async (chat) => chats.includes(chat),
});

const readsOf = (ctx, chat) =>
  ctx.node.calls.filter(
    (call) => call.method === 'read' && call.args.chat === chat,
  ).length;

const refuse = (ctx, ...methods) => {
  const refused = Promise.reject(coded('admission/required'));
  refused.catch(() => {});
  for (const method of methods) ctx.node.gates.set(method, refused);
};

const ROSTER_READS = ['read', 'roster', 'heads'];

const allow = (ctx) => {
  for (const method of ROSTER_READS) ctx.node.gates.delete(method);
};

const beforeRoster = async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { chat } = await found(ctx, 'alice', 'closed');
  refuse(ctx, 'read', 'roster');
  const device = await deviceOf(t, ctx, 'alice', 'a');
  await device.lists.reconnected();
  await until(() => summaryOf(device, chat)?.role === 'owner', 'the role');
  return { ctx, chat, device };
};

const adding = (ctx, tag) => ({ add: [as(ctx, tag, 'member')], remove: [] });

// The own items of a chat as the tabs were last told
const toldOf = (device, chat) =>
  device.events
    .filter(({ event, data }) => event === 'chat/changed' && data.chat === chat)
    .at(-1)?.data.pending ?? [];

const outcomeOf = async (device, chat, opId) => {
  const settled = () => {
    const item = toldOf(device, chat).find((found) => found.opId === opId);
    const isTold = item?.status === 'failed' || Boolean(item?.waits);
    return isTold ? item : null;
  };
  await until(settled, 'an item that waits or failed');
  const { status, code, waits } = settled();
  return `${status}:${code}:${waits}`;
};

test('a member is added before the roster is known', async (t) => {
  const { ctx, chat, device } = await beforeRoster(t);
  const { api } = device.lists;
  const body = adding(ctx, 'bob');
  const { opId } = await api.send({ chat, type: 'members', body });
  const outcome = await outcomeOf(device, chat, opId);
  assert.equal(outcome, 'pending::sync/offline');
  assert.deepEqual(typesIn(ctx, chat), []);
  allow(ctx);
  const group = ctx.node.chats.get(chat);
  await until(() => group.members.has(ctx.users.bob.userId), 'the member');
  assert.deepEqual(typesIn(ctx, chat), ['members']);
});

test('a sealed message is written before the roster is known', async (t) => {
  const { ctx, chat, device } = await beforeRoster(t);
  const { api } = device.lists;
  const message = { chat, type: 'message', body: text('early') };
  const { opId } = await api.send(message);
  const outcome = await outcomeOf(device, chat, opId);
  assert.equal(outcome, 'pending::sync/offline');
  allow(ctx);
  await until(() => typesIn(ctx, chat).length === 2, 'the message');
  assert.deepEqual(typesIn(ctx, chat), ['keys', 'message']);
});

// Retry timers are set, but come only after an hour
const farRetries = (t) => {
  const timers = { count: 0 };
  const { setTimeout: set } = globalThis;
  const later = (task, delay, ...args) => {
    if (delay < RETRY_MS / 2) return set(task, delay, ...args);
    timers.count++;
    return set(task, HOUR_MS, ...args).unref();
  };
  stubProperty(t, globalThis, 'setTimeout', later);
  return timers;
};

test('what waits for the roster goes when it comes', async (t) => {
  const { ctx, chat, device } = await beforeRoster(t);
  const { api } = device.lists;
  const timers = farRetries(t);
  const message = { chat, type: 'message', body: text('early') };
  const { opId } = await api.send(message);
  const outcome = await outcomeOf(device, chat, opId);
  assert.equal(outcome, 'pending::sync/offline');
  await until(() => timers.count > 0, 'the retry timer');
  assert.deepEqual(typesIn(ctx, chat), []);
  allow(ctx);
  await api.page({ chat });
  await until(() => typesIn(ctx, chat).length === 2, 'the message');
  assert.deepEqual(typesIn(ctx, chat), ['keys', 'message']);
});

test('a closed message waits for a key, not an online member', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { bob } = ctx.users;
  let blocked = true;
  const { read } = ctx;
  ctx.read = async (userId, after) => {
    if (blocked && userId === bob.userId) throw coded('account/missing');
    return read(userId, after);
  };
  const { chat } = await found(ctx, 'alice', 'closed', { bob: 'member' });
  const device = await deviceOf(t, ctx, 'alice', 'a');
  const { lists, storage } = device;
  await lists.reconnected();
  await untilRole(device, chat, bob.userId, 'the roster');
  const message = { chat, type: 'message', body: text('for bob') };
  const { opId } = await lists.api.send(message);
  assert.equal(await outcomeOf(device, chat, opId), 'pending::keys/none');
  const page = await lists.api.page({ chat });
  const pending = page.items.find((item) => item.opId === opId);
  assert.equal(pending.body.content, 'for bob');
  assert.deepEqual(typesIn(ctx, chat), []);
  await lists.close();

  blocked = false;
  const again = await deviceOf(t, ctx, 'alice', 'a', { reuse: storage });
  await again.lists.reconnected();
  await until(() => typesIn(ctx, chat).length === 2, 'the message');
  assert.deepEqual(typesIn(ctx, chat), ['keys', 'message']);
});

test('what waits for the key of a removed member goes', async (t) => {
  const ctx = await setup(t, ['alice', 'bob', 'eve']);
  const { alice, eve } = ctx.users;
  const { read } = ctx;
  ctx.read = async (userId, after) => {
    if (userId === eve.userId) throw coded('account/missing');
    return read(userId, after);
  };
  const roles = { bob: 'admin', eve: 'member' };
  const { chat } = await found(ctx, 'alice', 'closed', roles);
  const device = await deviceOf(t, ctx, 'alice', 'a');
  await device.lists.reconnected();
  await untilRole(device, chat, eve.userId, 'the roster');
  const { api } = device.lists;
  const timers = farRetries(t);
  const message = { chat, type: 'message', body: text('hello') };
  const { opId } = await api.send(message);
  const outcome = await outcomeOf(device, chat, opId);
  assert.equal(outcome, 'pending::keys/none');
  await until(() => timers.count > 0, 'the retry timer');
  await write(ctx, 'bob', chat, 'members', members(1, [], [eve.userId]));
  await ctx.node.tellHead(chat, alice, 'a');
  await loaded(device, chat, (page) => page.head.seq >= 2);
  await until(() => typesIn(ctx, chat).length === 2, 'the message');
  assert.deepEqual(typesIn(ctx, chat), ['keys', 'message']);
});

test('changes after a founding wait until it is read back', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const device = await deviceOf(t, ctx, 'alice', 'a');
  await device.lists.reconnected();
  const { api } = device.lists;
  refuse(ctx, ...ROSTER_READS);
  const { chat } = await api.found({ mode: 'closed', writers: 'all' });
  await until(() => ctx.node.chats.get(chat)?.roster === 1, 'the founding');
  const body = adding(ctx, 'bob');
  const { opId } = await api.send({ chat, type: 'members', body });
  await api.send({ chat, type: 'message', body: text('early') });
  const outcome = await outcomeOf(device, chat, opId);
  assert.equal(outcome, 'pending::sync/offline');
  allow(ctx);
  await until(() => typesIn(ctx, chat).length === 4, 'the message');
  const types = ['members', 'members', 'keys', 'message'];
  assert.deepEqual(typesIn(ctx, chat), types);
  assert.ok(ctx.node.chats.get(chat).members.has(ctx.users.bob.userId));
});

test('a roster without a founding does not hold other chats', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { chat } = await found(ctx, 'alice', 'closed');
  const other = await found(ctx, 'bob', 'ordinary', { alice: 'member' });
  const forged = { prior: 2, ...adding(ctx, 'bob') };
  const made = await sign(ctx, 'bob', chat, 'members', forged);
  const group = ctx.node.chats.get(chat);
  const content = { op: made.text, shown: group.shown };
  await group.log.append([{ operation: made.opId, content }]);
  group.roster = 2;
  refuse(ctx, 'read');
  const device = await deviceOf(t, ctx, 'alice', 'a');
  await device.lists.reconnected();
  await until(() => summaryOf(device, chat)?.role === 'owner', 'the role');
  const { api } = device.lists;
  const message = { type: 'message', body: text('hello') };
  const { opId } = await api.send({ chat, ...message });
  await api.send({ chat: other.chat, ...message });
  await until(() => typesIn(ctx, other.chat).length === 1, 'the other chat');
  const outcome = await outcomeOf(device, chat, opId);
  assert.equal(outcome, 'failed:entry/founding:');
  assert.deepEqual(typesIn(ctx, chat), []);
});

test('a removed account is told that its message is not sent', async (t) => {
  const { ctx, chat, device } = await beforeRoster(t);
  ctx.node.tellRemoved(chat, ctx.users.alice, 'a');
  await until(() => summaryOf(device, chat)?.role === null, 'no role');
  const { api } = device.lists;
  const message = { chat, type: 'message', body: text('late') };
  const { opId } = await api.send(message);
  const outcome = await outcomeOf(device, chat, opId);
  assert.equal(outcome, 'failed:chats/forbidden:');
  assert.deepEqual(typesIn(ctx, chat), []);
});

const admission = async (t, isFollowed) => {
  const { ChatWindow } = await import(`${STATIC}chat-window.js`);
  const ctx = await setup(t, ['ada', 'bob']);
  const chat = await foundOpen(ctx, 'ada', 'all');
  const send = (content) => write(ctx, 'ada', chat, 'message', text(content));
  const following = followingOf(isFollowed ? [chat] : []);
  const bob = await deviceOf(t, ctx, 'bob', 'a', { following });
  const { lists } = bob;
  const opened = new ChatWindow({ api: lists.api, scope: chat });
  const receive = async ({ seq, opId }) => {
    const changed = ({ event, data }) =>
      event === 'chat/changed' && data.seqs.includes(seq);
    await until(() => bob.events.some(changed), `message ${seq}`);
    await opened.apply(bob.events.find(changed).data);
    assert.ok(opened.has(opId));
  };
  refuse(ctx, 'subscribe', 'read', 'roster');
  await assert.rejects(lists.reconnected(), { code: 'admission/required' });
  await opened.newest();
  await lists.followedChanged([chat]);
  const before = await send('before');
  assert.equal(opened.size, 0);
  assert.deepEqual(callsFor(ctx, chat), ['read', 'roster']);

  const now = Date.now;
  stubProperty(t, Date, 'now', () => now() + HOUR_MS);
  ctx.node.gates.clear();
  const release = gate(ctx.node, 'heads');
  const accepted = lists.reconnected();
  await until(isCalled(ctx, 'heads'), 'subscription on admission');
  const during = await send('during');
  release();
  await accepted;
  assert.equal(readsOf(ctx, chat), 2);
  await receive(during);
  assert.equal(opened.get(before.opId).content, 'before');
  const after = await send('after');
  await ctx.node.tellHead(chat, ctx.users.bob, 'a');
  await receive(after);
  assert.equal([...opened.keys('message')].length, 3);
};

test('an open chat catches up on admission', (t) => admission(t, false));
test('a followed chat catches up on admission', (t) => admission(t, true));

test('linking a device renews followed chats on the first one', async (t) => {
  const ctx = await setup(t, ['ada', 'bob']);
  const chat = await foundOpen(ctx, 'ada', 'all');
  const following = followingOf([chat]);
  const bob = await deviceOf(t, ctx, 'bob', 'a', { following });
  await bob.lists.reconnected();
  const sent = await write(ctx, 'ada', chat, 'message', text('during sign-in'));
  await bob.lists.membershipChanged();
  assert.deepEqual(callsFor(ctx, chat), ['roster', 'read', 'roster', 'read']);
  const received = () => summaryOf(bob, chat)?.last?.opId === sent.opId;
  await until(received, 'the message sent during sign-in');
});

test('only a successful roster read counts as following', async (t) => {
  const ctx = await setup(t, ['ada', 'bob']);
  const chat = await foundOpen(ctx, 'ada', 'all');
  const following = followingOf([chat]);
  const bob = await deviceOf(t, ctx, 'bob', 'a', { following });
  refuse(ctx, 'roster');
  await bob.lists.reconnected();
  ctx.node.gates.delete('roster');
  await bob.lists.followedChanged();
  await bob.lists.followedChanged([chat]);
  assert.deepEqual(callsFor(ctx, chat), ['roster', 'roster', 'read']);
});

test('the next head retries a refused role lookup', async (t) => {
  const ctx = await setup(t, ['ada', 'bob']);
  const bob = await deviceOf(t, ctx, 'bob', 'a');
  await bob.lists.reconnected();
  const { chat } = await found(ctx, 'ada', 'ordinary', { bob: 'member' });
  refuse(ctx, 'heads');
  await ctx.node.tellHead(chat, ctx.users.bob, 'a');
  await until(() => bob.errors.length > 0, 'refused role');
  ctx.node.gates.delete('heads');
  await write(ctx, 'ada', chat, 'message', text('welcome'));
  await ctx.node.tellHead(chat, ctx.users.bob, 'a');
  await until(() => summaryOf(bob, chat)?.role === 'member', 'role');
});

test('a subscription that breaks off is made again', async (t) => {
  const ctx = await setup(t, ['ada', 'bob']);
  const bob = await deviceOf(t, ctx, 'bob', 'a');
  const { chat } = await found(ctx, 'ada', 'ordinary', { bob: 'member' });
  const lost = Promise.reject(coded('ETIMEOUT'));
  lost.catch(() => {});
  ctx.node.gates.set('heads', lost);
  await assert.rejects(bob.lists.reconnected(), { code: 'ETIMEOUT' });
  ctx.node.gates.delete('heads');
  await until(() => summaryOf(bob, chat)?.role === 'member', 'the chat');
});

test('a refused key lookup can be asked again', async (t) => {
  const tags = ['ada', 'bob'];
  const ctx = await setup(t, tags);
  const chat = `direct:${everyone(ctx, tags).join('_')}`;
  const key = await giveKey(ctx, 'ada', chat, tags);
  await write(ctx, 'ada', chat, 'message', text('hi'), { key });
  const bob = await deviceOf(t, ctx, 'bob', 'a');
  const newest = () => bob.lists.api.page({ chat, limit: 1 });
  refuse(ctx, 'find');
  assert.equal((await newest()).items[0].body, null);
  await until(() => summaryOf(bob, chat)?.last?.body === null, 'refused key');
  const refused = bob.errors.length;
  await newest();
  await until(() => bob.errors.length > refused, 'another key lookup');
  ctx.node.gates.delete('find');
  await bob.lists.reconnected();
  const opened = () => summaryOf(bob, chat)?.last?.body?.content === 'hi';
  await until(opened, 'the key after admission');
  assert.equal((await newest()).items[0].body.content, 'hi');
});

test('deleting a post while its confirmation is on the way', async (t) => {
  const { needsDelete } = await import(`${STATIC}chat-window.js`);
  const ctx = await setup(t, ['alice']);
  const chat = await foundOpen(ctx, 'alice', 'leaders');
  const device = await deviceOf(t, ctx, 'alice', 'a');
  const { api } = device.lists;
  await loaded(device, chat, (page) => page.head.seq === 1);
  device.client.active = false;
  const post = async () => {
    const body = { ...text('Body'), title: 'Title' };
    const { opId } = await api.send({ chat, type: 'message', body });
    const { items } = await api.page({ chat });
    const { status } = items.find((item) => item.opId === opId);
    assert.equal(status, 'pending');
    return { id: opId, status };
  };
  assert.equal(await needsDelete(api, chat, await post()), false);
  const pending = await post();
  device.client.active = true;
  await device.lists.reconnected();
  await loaded(device, chat, (page) => page.head.seq === 2);
  assert.equal(await needsDelete(api, chat, pending), true);
});

test('the catalogue names a feed by its verified founding', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const chat = await foundOpen(ctx, 'alice', 'leaders');
  const about = await write(ctx, 'alice', chat, 'about', { name: 'News' });
  const alice = await deviceOf(t, ctx, 'alice', 'a');
  assert.equal(await alice.lists.api.list({ chat, shown: true }), true);
  const bob = await deviceOf(t, ctx, 'bob', 'a', {
    following: followingOf([]),
  });
  const page = await bob.lists.api.catalogue({ limit: 32 });
  assert.equal(page.next, null);
  assert.equal(page.items.length, 1);
  const [item] = page.items;
  assert.equal(item.chat, chat);
  assert.equal(item.shown, 'feed');
  assert.equal(item.writers, 'leaders');
  assert.equal(item.about?.name, 'News');
  assert.equal(item.about?.op, about.opId);
  const { items } = await bob.lists.api.summary({ chats: [chat] });
  assert.equal(items[0].writers, 'leaders');
  assert.equal(items[0].about?.name, 'News');
  assert.equal(items[0].role, null);
  assert.deepEqual(bob.errors, []);
});

test('only a followed open chat is read after its heads', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const lobby = await foundOpen(ctx, 'alice', 'all');
  await write(ctx, 'alice', lobby, 'about', { name: 'Lobby' });
  await write(ctx, 'alice', lobby, 'message', text('hello'));
  const other = await foundOpen(ctx, 'alice', 'leaders');
  const followed = [lobby];
  const following = followingOf(followed);
  const bob = await deviceOf(t, ctx, 'bob', 'a', { following });
  await bob.lists.reconnected();
  const isRead = async () => {
    const { items } = await bob.lists.api.summary({});
    const found = items.find((item) => item.chat === lobby);
    return found?.about?.name === 'Lobby' && found.head.seq === 3;
  };
  await until(isRead, 'the followed chat');
  assert.ok(readsOf(ctx, lobby) > 0);
  await write(ctx, 'alice', other, 'message', text('unseen'));
  await bob.lists.api.catalogue({});
  await ctx.node.tellHead(other, ctx.users.bob, 'a');
  const isTold = () =>
    bob.events.some(
      ({ event, data }) =>
        event === 'chat/summary' &&
        data.items.some((item) => item.chat === other && item.head.seq === 2),
    );
  await until(async () => isTold(), 'the head of the other');
  assert.equal(readsOf(ctx, other), 0);
  followed.push(other);
  await bob.lists.followedChanged([other]);
  await until(async () => readsOf(ctx, other) > 0, 'the newly followed');
  assert.deepEqual(bob.errors, []);
});

test('trust recovers an ahead copy and keeps waiting entries', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { chat } = await found(ctx, 'bob', 'open');
  const device = await deviceOf(t, ctx, 'alice', 'a');
  const { lists, client } = device;
  const own = await write(ctx, 'alice', chat, 'message', text('lost'));
  await write(ctx, 'bob', chat, 'message', text('other'));
  const saved = await ctx.node.entries(chat);
  await lists.api.page({ chat });
  await lists.api.mark({ chat, seq: 3 });
  client.active = false;
  const pending = { chat, type: 'message', body: text('waiting') };
  const waiting = await lists.api.send(pending);
  const { chats } = client.api;
  const sent = [];
  chats.read = async () => {
    const [entry] = saved;
    const { seq, hash, period } = entry;
    const head = { chat, seq, hash, period, shown: 0 };
    return { head, entries: [entry] };
  };
  chats.roster = chats.read;
  chats.find = async () => ({ entries: [] });
  chats.append = async ({ ops }) => {
    sent.push(...ops);
    const refused = { status: 'refused', code: 'entry/key', seq: 0 };
    return { results: ops.map(() => refused) };
  };
  client.active = true;
  await lists.recover('');
  await until(() => sent.includes(saved[1].content.op), 'own signed text');
  const failed = async () => {
    const page = await lists.api.page({ chat });
    return (
      page.items.find((item) => item.opId === own.opId)?.status === 'failed'
    );
  };
  await until(failed, 'refused message');
  const page = await lists.api.page({ chat });
  assert.equal(page.head.read, 0);
  assert.equal(page.head.seq, 1);
  assert.ok(page.items.some((item) => item.opId === waiting.opId));
  assert.ok(!sent.includes(saved[2].content.op));
  const same = sent.filter(
    (op) => ctx.entry.readEntry(op).header.opId === own.opId,
  );
  assert.deepEqual(same, [saved[1].content.op]);
  await lists.api.retry({ chat, opId: own.opId });
  await until(() => sent.filter((op) => op === same[0]).length === 2, 'retry');
});

test('trust clears a pin and a picture held without a page', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { chat } = await found(ctx, 'bob', 'open');
  const { opId } = await write(ctx, 'bob', chat, 'message', text('pin'));
  await write(ctx, 'bob', chat, 'pin', { at: 1 }, { target: opId });
  const blob = '2'.repeat(64);
  const picture = photoOf(blob);
  await write(ctx, 'bob', chat, 'profile', { picture }, { blobs: [blob] });
  const { lists, client } = await deviceOf(t, ctx, 'alice', 'a');
  const authors = [ctx.users.bob.userId];
  assert.equal((await lists.api.pins({ chat })).items.length, 1);
  assert.equal((await lists.api.profiles({ chat, authors })).items.length, 1);
  const [entry] = await ctx.node.entries(chat);
  const { seq, hash, period } = entry;
  const head = { chat, seq, hash, period, shown: 0 };
  const { chats } = client.api;
  chats.read = async () => ({ head, entries: [entry] });
  chats.authors = async () => ({ head, profiles: [], entries: [], left: [] });
  await lists.recover('');
  client.active = false;
  assert.deepEqual((await lists.api.pins({ chat })).items, []);
  assert.deepEqual((await lists.api.profiles({ chat, authors })).items, []);
});

test('recovery resumes a batch before replacing a closed chat', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { chat } = await found(ctx, 'bob', 'closed', { alice: 'member' });
  const key = await giveKey(ctx, 'bob', chat, ['alice', 'bob']);
  await write(ctx, 'bob', chat, 'message', text('kept'), { key });
  for (let n = 0; n < 65; n++) {
    await write(ctx, 'alice', chat, 'message', text(String(n)), { key });
  }
  const device = await deviceOf(t, ctx, 'alice', 'a');
  const { lists, storage } = device;
  const saved = await ctx.node.entries(chat);
  await lists.api.page({ chat, limit: 100 });
  const entries = saved.slice(0, 3);
  const { seq, hash, period } = entries.at(-1);
  const head = { chat, seq, hash, period, shown: 1 };
  const sent = [];
  const batches = [];
  const restore = ({ client }) => {
    const { chats } = client.api;
    chats.read = async () => ({ head, entries });
    chats.heads = async () => ({ items: [], next: null });
    chats.find = async ({ ops }) => {
      batches.push(ops.length);
      return { entries: [] };
    };
    chats.append = async ({ ops }) => {
      sent.push(...ops);
      const refused = { status: 'refused', code: 'entry/key', seq: 0 };
      return { results: ops.map(() => refused) };
    };
  };
  restore(device);
  let progress;
  const stop = async (step) => {
    progress = step;
    throw coded('sync/offline');
  };
  await assert.rejects(lists.recover('', {}, stop), { code: 'sync/offline' });
  assert.deepEqual(batches, [64]);
  assert.deepEqual(sent, []);
  assert.equal(progress.before, 5);
  await lists.close();
  const again = await deviceOf(t, ctx, 'alice', 'a', { reuse: storage });
  restore(again);
  await again.lists.recover('', progress);
  await until(() => sent.length >= 65, 'both batches');
  assert.deepEqual(batches, [64, 1]);
  assert.deepEqual(
    sent,
    saved.slice(3).map((entry) => entry.content.op),
  );
  const page = await again.lists.api.page({ chat });
  const kept = page.items.find((item) => item.seq === 3);
  assert.equal(kept.body.content, 'kept');
  const failed = page.items.find((item) => item.opId === saved[3].operation);
  assert.equal(failed.body.content, '0');
  assert.equal(failed.status, 'failed');
});

test('a newer node head does not cover a divergent copy', async (t) => {
  const ctx = await setup(t, ['alice']);
  const { chat } = await found(ctx, 'alice', 'ordinary');
  await write(ctx, 'alice', chat, 'message', text('missing'));
  const { lists, client } = await deviceOf(t, ctx, 'alice', 'a');
  await lists.api.page({ chat });
  const accounts = new Map([[ctx.users.alice.userId, ctx.users.alice]]);
  const node = await createChatNode({ accounts });
  t.after(() => node.close());
  const [founding] = await ctx.node.entries(chat);
  await node.store(chat, founding.content.op);
  await writeMany({ ...ctx, node }, 'alice', chat, 'restored ', 2);
  Object.assign(client.api.chats, node.apiFor(ctx.users.alice, 'a'));
  await lists.reconnected();
  await lists.recover('');
  const entries = await node.entries(chat);
  await until(async () => (await node.entries(chat)).length === 4, 'replay');
  const page = await lists.api.page({ chat });
  assert.equal(
    page.items.find((item) => item.seq === 2).opId,
    entries[1].operation,
  );
});

test('a gap filled during a read keeps the newest page live', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const chat = await foundOpen(ctx, 'bob', 'all');
  await writeMany(ctx, 'bob', chat, 'message ', 2);
  const { lists, storage, client } = await deviceOf(t, ctx, 'alice', 'a');
  client.active = false;
  const copy = storage.entryCopy('chat-entry', chat);
  const head = await ctx.node.chats.get(chat).log.head();
  const entries = await ctx.node.entries(chat);
  const { seq, period, operation, prev, skip, digest, hash } = entries[2];
  const link = { seq, period, operation, prev, skip, digest, hash };
  await copy.store({ head, entries: [...entries.slice(0, 2), link] });
  stubProperty(t, storage, 'entryCopy', () => copy);
  const read = copy.read.bind(copy);
  stubProperty(t, copy, 'read', async (range) => {
    const page = await read(range);
    if (page.missing.length > 0) await copy.store({ head, entries });
    return page;
  });
  const page = (after) => lists.api.page({ chat, after, limit: 100 });
  const first = await page(1);
  assert.deepEqual(first.missing, [{ first: 3, last: 3 }]);
  assert.equal(first.more.after, false);
  assert.equal((await page(2)).items[0].body.content, 'message 1');
  assert.equal((await page(3)).more.after, false);
  const older = await lists.api.page({ chat, after: 1, limit: 1 });
  assert.equal(older.more.after, true);
});

test('path links stay holes until the page is needed', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { chat } = await found(ctx, 'bob', 'open');
  await writeMany(ctx, 'bob', chat, 'text ', 120);
  const device = await deviceOf(t, ctx, 'alice', 'a');
  const { lists, client, storage, events } = device;
  const { chats } = client.api;
  const { read, on } = chats;
  let mark;
  chats.on = (name, handler) => {
    if (name === 'mark') mark = handler;
    return on(name, handler);
  };
  chats.state = async () => ({ extra: [] });
  const asked = [];
  chats.read = async (args) => {
    asked.push(args);
    const page = await read(args);
    const last = args.before ? args.before - 1 : page.head.seq;
    const after = args.after ?? last - args.limit;
    const entries = page.entries.map((entry) => {
      if (entry.seq > after && entry.seq <= after + args.limit) return entry;
      const { seq, period, operation, prev, skip, digest, hash } = entry;
      return { seq, period, operation, prev, skip, digest, hash };
    });
    return { ...page, entries };
  };
  const copy = storage.entryCopy('chat-entry', chat);
  const { log } = ctx.node.chats.get(chat);
  const head = await log.head();
  const path = await log.verify({
    from: head.seq,
    hash: head.hash,
    to: 1,
    links: true,
  });
  await copy.store({ head, entries: path.entries });
  const page = await lists.api.page({ chat, after: 0, limit: 2 });
  assert.deepEqual(
    page.items.map((item) => item.seq),
    [1, 2],
  );
  const newest = await copy.read({ limit: 1 });
  assert.deepEqual(newest.missing, [{ first: 121, last: 121 }]);
  assert.equal(page.more.after, false);
  await flush();
  const changes = events.filter((item) => item.event === 'chat/changed');
  const positions = changes.flatMap((item) => item.data.seqs);
  assert.deepEqual(positions, [1, 2]);
  const result = await lists.api.page({ chat, before: 122, limit: 1 });
  assert.equal(result.items[0].body.content, 'text 119');
  assert.equal(asked.at(-1).before, 122);
  mark({ chat, userId: device.user.userId, seq: 120 });
  const summary = () =>
    events.findLast((item) => item.event === 'chat/summary')?.data.items[0];
  await until(() => summary()?.read.seq === 120, 'own mark');
  assert.equal(summary().unread, 1);
  assert.deepEqual(device.errors, []);
});

test('trust checks a stored message still waiting for its copy', async (t) => {
  const ctx = await setup(t, ['alice']);
  const { chat } = await found(ctx, 'alice', 'ordinary');
  const { lists, client } = await deviceOf(t, ctx, 'alice', 'a');
  await lists.api.page({ chat });
  const { chats } = client.api;
  const { append, read } = chats;
  const seen = Promise.withResolvers();
  const sent = [];
  chats.append = async (args) => {
    sent.push(...args.ops);
    if (sent.length > 1) return append(args);
    return { results: [{ status: 'stored', seq: 2, code: '' }] };
  };
  chats.read = async (args) => {
    if (args.after === 1) seen.resolve();
    return read(args);
  };
  await lists.api.send({ chat, type: 'message', body: text('signed') });
  await seen.promise;
  await lists.recover('');
  const entries = () => ctx.node.entries(chat);
  await until(async () => (await entries()).length === 2, 'own message');
  assert.deepEqual(sent, [sent[0], sent[0]]);
  assert.equal((await entries())[1].content.op, sent[0]);
});

test('a closed message fetches the key behind a link', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { chat } = await found(ctx, 'bob', 'closed', { alice: 'member' });
  const key = await giveKey(ctx, 'bob', chat, ['alice', 'bob']);
  await write(ctx, 'bob', chat, 'message', text('closed'), { key });
  const { lists, client, storage } = await deviceOf(t, ctx, 'alice', 'a');
  const { log } = ctx.node.chats.get(chat);
  const head = await log.head();
  const proof = { from: head.seq, hash: head.hash, to: 1, links: true };
  const { entries } = await log.verify(proof);
  const copy = storage.entryCopy('chat-entry', chat);
  await copy.store({ entries, head });
  const { chats } = client.api;
  chats.state = async () => ({ extra: [] });
  const asked = Promise.withResolvers();
  const { find } = chats;
  chats.find = async (args) => {
    asked.resolve(args);
    return find(args);
  };
  const args = { chat, after: 2, limit: 1 };
  await lists.api.page(args);
  assert.deepEqual(await asked.promise, { chat, commits: [key.commit] });
  await until(async () => {
    const page = await lists.api.page(args);
    return page.items[0]?.body?.content === 'closed';
  }, 'the key');
});

const historyChat = async (t, count) => {
  const tags = ['alice', 'bob'];
  const ctx = await setup(t, tags);
  const chat = `direct:${everyone(ctx, tags).join('_')}`;
  const key = await giveKey(ctx, 'alice', chat, tags);
  const nodeChat = ctx.node.chats.get(chat);
  const { log } = nodeChat;
  const verify = log.verify.bind(log);
  stubProperty(t, log, 'verify', (args) => verify({ ...args, links: true }));
  nodeChat.members.set(ctx.users.bob.userId, 'member');
  const put = (type, body, extra = {}) =>
    write(ctx, 'alice', chat, type, body, { key, ...extra });
  const say = (timestamp) =>
    put('message', {
      ...text(`line ${timestamp}`),
      timestamp,
    });
  for (let i = 1; i <= count; i++) await say(i);
  return { ctx, chat, key, put, say };
};

test('a removed contact picture stays gone offline', async (t) => {
  const { ctx, chat, put } = await historyChat(t, 0);
  const picture = pictureOf(Buffer.alloc(32, 7).toString('base64url'));
  await put('profile', { picture }, { blobs: [picture.blob] });
  const { lists, client, errors } = await deviceOf(t, ctx, 'bob', 'a');
  const authors = [ctx.users.alice.userId];
  const profile = async () => {
    const { items } = await lists.api.profiles({ chat, authors });
    return items[0];
  };
  await lists.reconnected();
  assert.deepEqual((await profile()).picture, picture);
  const removed = await put('profile', { picture: null }, { seen: 2 });
  await lists.reconnected();
  await until(async () => (await profile())?.op === removed.opId, 'removal');
  client.active = false;
  await lists.restart();
  assert.deepEqual(await profile(), {
    userId: authors[0],
    op: removed.opId,
    picture: null,
  });
  assert.deepEqual(errors, []);
});

const completed = (lists) =>
  until(async () => {
    const history = await lists.api.history({});
    return history.complete === 1;
  }, 'the whole direct list');

test('a full device fills and searches an unopened chat', async (t) => {
  const { ctx, chat, say } = await historyChat(t, 110);
  await ctx.users.bob.add('b');
  const last = await say(0);
  const { lists, client, errors } = await deviceOf(t, ctx, 'bob', 'b');
  await lists.reconnected();
  await completed(lists);
  const calls = ctx.node.calls.filter((call) => call.method === 'read');
  assert.deepEqual(
    calls.map(({ args }) => args.before),
    [113, 63, 13],
  );
  assert.ok(calls.every(({ args }) => args.limit <= 50));
  assert.equal(calls[1].args.known, 112);
  await lists.reconnected();
  assert.equal(ctx.node.calls.filter((c) => c.method === 'read').length, 3);
  client.active = false;
  await lists.restart();
  const { api } = lists;
  assert.equal((await api.history({})).complete, 1);
  const page = await api.page({ chat, limit: 3 });
  assert.deepEqual(
    page.items.map((i) => i.body.timestamp),
    [108, 109, 110],
  );
  const earlier = await api.page({
    chat,
    before: page.items[0].opId,
    limit: 3,
  });
  assert.deepEqual(
    earlier.items.map((i) => i.body.timestamp),
    [105, 106, 107],
  );
  const next = await api.page({ chat, after: last.opId, limit: 3 });
  assert.deepEqual(
    next.items.map((i) => i.body.timestamp),
    [1, 2, 3],
  );
  const around = await api.page({ chat, around: last.opId, limit: 3 });
  assert.deepEqual(
    around.items.map((i) => i.body.timestamp),
    [0, 1, 2],
  );
  const search = await api.search({ chat, text: 'line 0' });
  assert.deepEqual(
    search.items.map((item) => item.opId),
    [last.opId],
  );
  const { items } = await api.summary({ chats: [chat] });
  assert.equal(items[0].unread, 111);
  assert.equal(items[0].read.seq, 0);
  assert.deepEqual(errors, []);
});

test('a fetched key puts the open messages back in time order', async (t) => {
  const { ctx, chat, say } = await historyChat(t, 1);
  await say(0);
  const { lists, client, storage } = await deviceOf(t, ctx, 'bob', 'a');
  const release = gate(ctx.node, 'find');
  const newest = () => lists.api.page({ chat, limit: 2 });
  assert.equal((await newest()).items[0].body, null);
  release();
  const opened = async () => {
    const scope = `local:chat-order::${chat}`;
    const query = { entity: 'chat-order', scope, sort: 'oldest', limit: 1 };
    const { items } = await storage.query(query);
    return items[0]?.data.oldest.startsWith('0'.repeat(16));
  };
  await until(opened, 'signed timestamps', 1000);
  client.active = false;
  const page = await newest();
  assert.deepEqual(
    page.items.map((i) => i.body.timestamp),
    [0, 1],
  );
});

test('a waiting position read again drops no other one', async (t) => {
  const { ctx, chat } = await historyChat(t, 500);
  const { lists, events } = await deviceOf(t, ctx, 'bob', 'a');
  const release = gate(ctx.node, 'find');
  const waiting = async (before) => {
    const page = await lists.api.page({ chat, before, limit: 100 });
    return page.items.filter((item) => item.body === null).length;
  };
  for (let before = 502; before > 2; before -= 100) {
    assert.equal(await waiting(before), 100);
  }
  assert.equal(await waiting(102), 100);
  events.length = 0;
  release();
  const reopened = () => events.find(({ data }) => data.seqs?.length > 0);
  await until(reopened, 'the fetched key');
  assert.equal(reopened().data.seqs.length, 500);
});

test('a missing key needs a proof to advance history', async (t) => {
  const { ctx } = await historyChat(t, 51);
  const { lists, client, errors } = await deviceOf(t, ctx, 'bob', 'a');
  let requests = 0;
  const { chats } = client.api;
  const { find } = chats;
  chats.find = async (args) => {
    requests++;
    const reply = await find(args);
    reply.entries = reply.entries.filter((e) => e.seq === 1);
    return reply;
  };
  await lists.reconnected();
  await until(async () => {
    const status = await lists.api.history({});
    return errors.length > 0 || status.complete;
  }, 'untrusted proof');
  assert.equal(requests, 2);
  assert.equal(errors[0]?.code, 'EUNTRUSTED');
  assert.equal((await lists.api.history({})).complete, 0);
});

test('a reply counts when its parent arrives on an older page', async (t) => {
  const { ctx, chat, key, put, say } = await historyChat(t, 0);
  const parent = await write(ctx, 'bob', chat, 'message', text('me'), { key });
  for (let i = 0; i < 51; i++) await say(i + 1);
  for (let i = 0; i < 65; i++) {
    await put('message', { ...text('reply'), replyTo: parent.opId });
  }
  const { lists, client } = await deviceOf(t, ctx, 'bob', 'a');
  await lists.reconnected();
  await completed(lists);
  client.active = false;
  const summary = async () => {
    const { items } = await lists.api.summary({ chats: [chat] });
    return items[0];
  };
  assert.equal((await summary()).replies, 65);
  await lists.api.mark({ chat, seq: 54 });
  assert.equal((await summary()).replies, 64);
  await lists.api.mark({ chat, seq: 118 });
  assert.equal((await summary()).replies, 0);
});

test('linked and recovered devices use prior', async (t) => {
  const { createSeeds } = await import(`${STATIC}account-seeds.js`);
  const { pairOfSeed } = await import(`${STATIC}account-keys.js`);
  const { ctx, chat } = await historyChat(t, 2);
  const { bob } = ctx.users;
  await bob.recover('back');
  await bob.add('later');
  assert.ok(bob.state().number > 0);
  for (const label of ['back', 'later']) {
    const device = bob.devices[label];
    const seeds = await createSeeds({
      deviceId: device.deviceId,
      keys: device.keys.encKeys,
      texts: bob.texts(),
    });
    const pairOf = async (number) => pairOfSeed(await seeds.seed(number));
    const deviceOptions = { pairOf };
    const reader = await deviceOf(t, ctx, 'bob', label, deviceOptions);
    await reader.lists.reconnected();
    await completed(reader.lists);
    reader.client.active = false;
    const { items } = await reader.lists.api.page({ chat });
    assert.deepEqual(
      items.map((i) => i.body.content),
      ['line 1', 'line 2'],
    );
  }
});

test('a storage device only keeps sealed entries', async (t) => {
  const { ctx, chat } = await historyChat(t, 3);
  await ctx.users.bob.add('store', 'storage');
  let opened = false;
  const pairOf = () => {
    opened = true;
    throw new Error('opening on storage');
  };
  const device = await deviceOf(t, ctx, 'bob', 'store', { pairOf });
  const { lists, storage } = device;
  await lists.reconnected();
  await completed(lists);
  const copy = storage.entryCopy('chat-entry', chat);
  const { entries } = await copy.read({ limit: 4 });
  assert.equal(entries.length, 4);
  assert.equal(opened, false);
  assert.equal(JSON.parse(entries[1].content.op).body, undefined);
  const args = { chat, type: 'message', body: text('no') };
  await assert.rejects(lists.api.send(args), { code: 'auth/denied' });
  assert.deepEqual((await lists.api.page({ chat })).items, []);
  assert.equal(opened, false);
});

test('direct changes, pins and profile survive restart', async (t) => {
  const { ctx, chat, put, say } = await historyChat(t, 0);
  const { opId: target } = await say(1);
  const edit = (edited, content) =>
    put('edit', { content, edited }, { target });
  await edit(20, 'changed');
  await edit(10, 'obsolete');
  await put('pin', { at: 1 }, { target, seen: 20 });
  await put('unpin', { at: 1 }, { target, seen: 10 });
  const top = await put('profile', { picture: null }, { seen: 30 });
  await put('profile', { picture: null }, { seen: 15 });
  for (let i = 2; i <= 55; i++) await say(i);
  const { lists, client } = await deviceOf(t, ctx, 'bob', 'a');
  await lists.reconnected();
  await completed(lists);
  client.active = false;
  await lists.restart();
  const { api } = lists;
  const authors = [ctx.users.alice.userId];
  const profiles = await api.profiles({ chat, authors });
  assert.equal(profiles.items[0].op, top.opId);
  const page = await api.page({ chat, around: target, limit: 1 });
  const { ChatWindow } = await import(`${STATIC}chat-window.js`);
  const view = ChatWindow.of(chat, page.items.concat(page.related));
  assert.equal(view.get(target).content, 'changed');
  assert.equal(view.get(target).pinned, true);
  assert.deepEqual(
    (await api.pins({ chat })).items.map((i) => i.opId),
    [target],
  );
  const search = async (text) => (await api.search({ chat, text })).items;
  assert.deepEqual(await search('obsolete'), []);
  assert.equal((await search('changed'))[0].opId, target);
});

test('disconnect before a history reply keeps the cursor', async (t) => {
  const { ctx, chat } = await historyChat(t, 60);
  const { lists, client, storage } = await deviceOf(t, ctx, 'bob', 'a');
  const { chats } = client.api;
  const { read } = chats;
  const stopped = Promise.withResolvers();
  chats.read = async (args) => {
    const reply = await read(args);
    client.active = false;
    stopped.resolve();
    return reply;
  };
  await lists.reconnected();
  assert.equal(typeof lists.api.history, 'function');
  await stopped.promise;
  await flush();
  assert.equal((await storage.entryCopy('chat-entry', chat).head()).seq, 0);
  client.active = true;
  chats.read = read;
  await lists.reconnected();
  await completed(lists);
  const reads = ctx.node.calls.filter((call) => call.method === 'read');
  assert.deepEqual(
    reads.map(({ args }) => args.before),
    [62, 62, 12],
  );
});

test('an offline direct mark retries only the highest shown seq', async (t) => {
  const { ctx, chat, say } = await historyChat(t, 2);
  await say(0);
  const { lists, client } = await deviceOf(t, ctx, 'bob', 'a');
  const marked = [];
  client.api.chats.mark = async ({ seq }) => {
    marked.push(seq);
    return { seq, shown: seq - 1 };
  };
  await lists.reconnected();
  await loaded({ lists }, chat, (p) => p.items.length === 3);
  client.active = false;
  await lists.api.mark({ chat, seq: 3 });
  const partial = await lists.api.summary({ chats: [chat] });
  assert.equal(partial.items[0].unread, 1);
  await lists.api.mark({ chat, seq: 4 });
  const all = await lists.api.summary({ chats: [chat] });
  assert.equal(all.items[0].unread, 0);
  client.active = true;
  await lists.reconnected();
  assert.deepEqual(marked, [4]);
});

test('history pauses on a full disk and keeps a rewritten copy', async (t) => {
  const { ctx, chat, say } = await historyChat(t, 52);
  const { lists, client, storage } = await deviceOf(t, ctx, 'bob', 'a');
  const { chats } = client.api;
  const { read } = chats;
  const attempts = [];
  chats.read = async (args) => {
    attempts.push(args.before);
    if (attempts.length === 2) throw new DOMException('', 'QuotaExceededError');
    if (attempts.length === 4) throw coded('EUNTRUSTED');
    if (attempts.length === 5) throw coded('EREWRITTEN');
    return read(args);
  };
  const problem = async (name) =>
    until(async () => {
      const status = await lists.api.history({});
      return status.problem === name;
    }, name);
  await lists.reconnected();
  await problem('space');
  assert.deepEqual(attempts, [54, 4]);
  await lists.api.history({ retry: true });
  await completed(lists);
  assert.deepEqual(attempts, [54, 4, 4]);
  await say(53);
  await ctx.node.tellHead(chat, ctx.users.bob, 'a');
  await problem('rewritten');
  await lists.reconnected();
  const copy = storage.entryCopy('chat-entry', chat);
  assert.equal((await copy.head()).seq, 53);
  assert.equal((await copy.read({ limit: 1 })).entries.length, 1);
  assert.deepEqual(attempts, [54, 4, 4, 55, 55]);
});

test('an invalid signature keeps the history cursor still', async (t) => {
  const { ctx, chat, key } = await historyChat(t, 1);
  const entry = await sign(ctx, 'alice', chat, 'message', text('no'), { key });
  const { sig } = JSON.parse(entry.text);
  const bad = sig[0] === 'A' ? 'B' : 'A';
  const op = entry.text.replace(sig, bad + sig.slice(1));
  const content = { op, shown: 2 };
  const { log } = ctx.node.chats.get(chat);
  await log.append([{ operation: entry.opId, content }]);
  const { lists, errors, storage } = await deviceOf(t, ctx, 'bob', 'a');
  await lists.reconnected();
  assert.equal(typeof lists.api.history, 'function');
  await until(
    () => errors.some((e) => e.code === 'entry/signature'),
    'refusal',
  );
  assert.equal((await lists.api.history({})).complete, 0);
  const copy = storage.entryCopy('chat-entry', chat);
  assert.equal(await copy.find(entry.opId), null);
});

const guestChat = async (t) => {
  const tags = ['alice', 'bob'];
  const ctx = await setup(t, tags);
  const chat = `direct:${everyone(ctx, tags).join('_')}`;
  const accounts = new Map(
    tags.map((id) => {
      const user = ctx.users[id];
      return [user.userId, user];
    }),
  );
  const other = await createChatNode({ accounts });
  t.after(() => other.close());
  const peer = { refused: '', away: false, calls: [], marks: [] };
  const nodes = {
    async call(id, method, args) {
      assert.equal(id, chat.slice(7));
      peer.calls.push({ method, ...args });
      if (peer.away) throw coded('guest/unavailable');
      if (method === 'chats/mark') {
        peer.marks.push(args.op);
        return true;
      }
      if (method === 'chats/have') {
        const ops = [];
        for (const [op, digest] of args.ops) {
          const found = await other.chats.get(chat)?.log.find(op);
          if (!found) continue;
          const actual = await ctx.entry.entryDigest(found.content.op);
          if (actual === digest) ops.push(op);
        }
        return { ops };
      }
      assert.equal(method, 'chats/append');
      const results = [];
      for (const text of args.ops) {
        const entry = ctx.entry.readEntry(text);
        assert.equal(entry.header.userId, ctx.users.alice.userId);
        if (entry.header.type === 'message' && peer.refused) {
          results.push({ status: 'refused', code: peer.refused });
          continue;
        }
        const { status, code } = await other.store(chat, text);
        results.push({ status, code });
      }
      if (peer.lost) {
        peer.lost = false;
        throw coded('sync/offline');
      }
      return { results };
    },
  };
  const settings = {
    nodes,
    direct: (offer) => peer.direct?.(offer),
    remote: () => 'B',
    blockOf: async () => (peer.blocked ? 'chat/blocked' : ''),
  };
  const a = await deviceOf(t, ctx, 'alice', 'a', settings);
  const send = (content) =>
    a.lists.api.send({ chat, type: 'message', body: text(content) });
  const texts = async (node) =>
    (await node.entries(chat)).map((e) => e.content.op);
  return { ctx, chat, a, other, peer, send, texts, settings };
};

test('a guest retries a lost reply during a local outage', async (t) => {
  const { ctx, chat, a, other, peer, send, texts } = await guestChat(t);
  a.client.active = false;
  peer.lost = true;
  const { opId } = await send('offline');
  await until(async () => (await texts(other)).length === 2, 'guest append');
  const offered = await texts(other);
  assert.deepEqual(await texts(ctx.node), []);
  assert.equal(JSON.parse(offered[1]).opId, opId);
  await a.lists.restart();
  a.client.active = true;
  await a.lists.reconnected();
  const page = await loaded(a, chat, (p) => p.items[0]?.seq > 0);
  assert.equal(page.items[0].delivered, undefined);
  assert.deepEqual(await texts(ctx.node), offered);
  assert.deepEqual(await texts(other), offered);
  assert.deepEqual(peer.marks, []);
  await a.lists.api.mark({ chat, seq: page.items[0].seq });
  await until(() => peer.marks.length, 'shown operation');
  assert.deepEqual(peer.marks, [opId]);
});

test('only the missing server waits until the copy arrives', async (t) => {
  const { chat, a, peer, send } = await guestChat(t);
  peer.away = true;
  await send('queued');
  const page = await loaded(a, chat, (p) => p.items[0]?.seq > 0);
  assert.equal(page.items[0].waits, 'chat/copy');
  assert.equal(page.items[0].code, '');
  peer.away = false;
  await a.lists.reconnected();
  await loaded(a, chat, (p) => p.items[0]?.waits === '');
});

test('a guest refusal leaves the local copy sent', async (t) => {
  const { chat, a, peer, send } = await guestChat(t);
  peer.away = true;
  const { opId } = await send('local');
  const page = await loaded(a, chat, (p) => p.items[0]?.seq > 0);
  assert.equal(page.items[0].status, 'confirmed');
  assert.equal(page.items[0].code, '');
  await a.lists.peer.delivered(chat, [opId]);
  await a.lists.restart();
  peer.away = false;
  peer.refused = 'chats/conflict';
  await a.lists.reconnected();
  const failed = await loaded(a, chat, (p) => p.items[0]?.code === 'chat/copy');
  assert.equal(failed.items.length, 1);
  assert.equal(failed.items[0].delivered, true);
  assert.equal(failed.items[0].body.content, 'local');
});

test('two-node Undo cancels locally and never sends restore', async (t) => {
  const { ctx, chat, peer, a, send, texts } = await guestChat(t);
  const { opId: target } = await send('keep');
  await loaded(a, chat, (p) => p.items[0]?.seq > 0);
  const body = { at: Date.now() };
  const { api } = a.lists;
  const { opId } = await api.send({ chat, type: 'delete', body, target });
  await pause(50);
  assert.equal(await api.cancel({ chat, opId }), true);
  const denied = api.send({ chat, type: 'restore', body, target });
  await assert.rejects(denied, { code: 'entry/type' });
  assert.equal((await texts(ctx.node)).length, 2);
  assert.ok(!JSON.stringify(peer.calls).includes(opId));
});

test('two full devices check the same unopened chat', async (t) => {
  const { ctx, chat, a, settings, other, texts } = await guestChat(t);
  await a.lists.close();
  const { alice } = ctx.users;
  await alice.add('b');
  await alice.add('c');
  const key = await giveKey(ctx, 'alice', chat, ['alice', 'bob']);
  await write(ctx, 'alice', chat, 'message', text('from a'), { key });
  ctx.node.chats.get(chat).members.set(alice.userId, 'member');
  const devices = await Promise.all(
    ['b', 'c'].map((label) => deviceOf(t, ctx, 'alice', label, settings)),
  );
  await Promise.all(devices.map(({ lists }) => lists.reconnected()));
  await until(async () => (await texts(other)).length === 2, 'missing entries');
  assert.deepEqual(await texts(other), await texts(ctx.node));
  const { opId } = await write(ctx, 'alice', chat, 'message', text('again'), {
    key,
  });
  await ctx.node.tellHead(chat, alice, 'b');
  await until(() => other.chats.get(chat).log.find(opId), 'head');
  assert.deepEqual(await texts(other), await texts(ctx.node));
});

test('a contact brings a repeated offer home after restart', async (t) => {
  const settings = {
    remote: () => 'other',
    nodes: {
      call: async () => {
        throw coded('guest/unavailable');
      },
    },
  };
  const { ctx, chat, a, b, send, items } = await directPair(t, settings);
  a.client.active = false;
  b.client.active = false;
  const { opId, frame } = await send('message', text('twice'));
  assert.ok(frame.keys);
  for (let i = 0; i < 2; i++) {
    assert.equal(await b.take(a, frame), true);
    const ack = b.frames.at(-1);
    assert.ok(ack.ops.includes(opId));
    await a.take(b, ack);
  }
  assert.equal((await items(a))[0].delivered, true);
  assert.equal((await items(b)).length, 1);
  assert.deepEqual(await ctx.node.entries(chat), []);
  await b.lists.restart();
  b.client.active = true;
  await b.lists.reconnected();
  await loaded(b, chat, (p) => p.items[0]?.seq > 0);
  const entries = await ctx.node.entries(chat);
  assert.deepEqual(
    entries.map((e) => e.content.op),
    [frame.keys, frame.entry],
  );
  await b.take(a, frame);
  assert.equal((await items(b)).length, 1);
  assert.deepEqual(a.errors.concat(b.errors), []);
});

test('a block suspends both pending writes until unblocked', async (t) => {
  const { ctx, chat, a, peer, send, texts, other } = await guestChat(t);
  a.client.active = false;
  peer.away = true;
  await send('held');
  await until(() => peer.calls.length > 0, 'the first guest attempt');
  peer.blocked = true;
  await a.lists.blocksChanged();
  peer.away = false;
  a.client.active = true;
  await a.lists.reconnected();
  await pause(80);
  assert.deepEqual(await texts(ctx.node), []);
  assert.deepEqual(await texts(other), []);
  peer.blocked = false;
  await a.lists.blocksChanged();
  await loaded(a, chat, (p) => p.items[0]?.seq > 0);
  await until(async () => (await texts(other)).length === 2, 'unblocked');
  assert.deepEqual(await texts(ctx.node), await texts(other));
});

test('a guest write resumes before the home node is back', async (t) => {
  const { ctx, chat, a, peer, send, texts, other } = await guestChat(t);
  a.client.active = false;
  peer.away = true;
  await send('neither node');
  await until(() => peer.calls.length > 0, 'first attempt');
  peer.away = false;
  await a.lists.restart();
  await until(async () => (await texts(other)).length === 2, 'second attempt');
  assert.deepEqual(await texts(ctx.node), []);
  await loaded(a, chat, (p) => p.items[0]?.waits === 'chat/home');
});

test('both nodes hold a deletion for seven seconds', async (t) => {
  const { ctx, chat, a, send, texts, other } = await guestChat(t);
  const { opId: target } = await send('delete me');
  await loaded(a, chat, (p) => p.items[0]?.seq > 0);
  await until(async () => (await texts(other)).length === 2, 'both stored');
  const at = Date.now();
  const { api } = a.lists;
  const { opId } = await api.send({
    chat,
    target,
    type: 'delete',
    body: { at },
    delay: 1,
  });
  const gone = async () => {
    const ids = await Promise.all([texts(other), texts(ctx.node)]);
    if (ids.some((list) => list.length > 2)) assert.ok(Date.now() >= at + 7000);
    return ids.every((list) => list.length === 3);
  };
  await until(gone, 'deletion on both nodes', 12000);
  assert.equal(await api.cancel({ chat, opId }), false);
  assert.deepEqual(await texts(other), await texts(ctx.node));
});

test('a guest failure is visible while the home node is away', async (t) => {
  const { chat, a, peer, send } = await guestChat(t);
  a.client.active = false;
  peer.refused = 'entry/denied';
  await send('copy refused');
  const failed = await loaded(a, chat, (p) => p.items[0]?.code === 'chat/copy');
  assert.equal(failed.items[0].status, 'pending');
});

test('a new direct offer includes the key waiting on the guest', async (t) => {
  const { ctx, chat, a, peer, send, texts } = await guestChat(t);
  peer.away = true;
  await send('first');
  await loaded(a, chat, (p) => p.items[0]?.seq > 0);
  const [key] = await texts(ctx.node);
  const offers = [];
  peer.direct = (item) => offers.push(item);
  const { opId } = await send('next');
  await until(() => offers.length, 'direct');
  assert.equal(offers[0].opId, opId);
  assert.equal(offers[0].keys, key);
});

test('an entry the node erased is erased in the copy', async (t) => {
  const ctx = await setup(t, ['alice']);
  const { chat } = await found(ctx, 'alice', 'ordinary');
  await write(ctx, 'alice', chat, 'message', text('secret'));
  const device = await deviceOf(t, ctx, 'alice', 'a');
  await loaded(device, chat, (page) => page.items.length === 2);
  const copy = device.storage.entryCopy('chat-entry', chat);
  const stored = async () => (await copy.read({ after: 1, limit: 1 })).entries;
  assert.equal((await stored())[0].erased, false);
  const { chats } = device.client.api;
  const { read } = chats;
  chats.read = async (args) => {
    const page = await read(args);
    const entries = page.entries.map((entry) =>
      entry.seq === 2
        ? { ...entry, salt: null, content: null, erased: true }
        : entry,
    );
    return { ...page, entries };
  };
  await device.lists.api.page({ chat });
  await until(async () => (await stored())[0].erased, 'the erasure');
  assert.deepEqual(device.errors, []);
});

const POST = 65536;
const POSTS = 120;

// A feed whose posts have the largest size, all in the copy of a device
// that is offline: a page of the copy ends long before its limit
const largeFeed = async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const chat = await foundOpen(ctx, 'bob', 'leaders');
  const file = { blob: 'c'.repeat(64), key: '', details: '' };
  const named = { ...file, name: 'a.png', mime: 'image/png', size: 3 };
  const posts = [];
  for (let i = 0; i < POSTS; i++) {
    const body = text(`post ${i} `.padEnd(POST, 'x'));
    const isFirst = i === 0;
    const files = isFirst ? [named] : [];
    const extra = isFirst ? { blobs: [named.blob], parts: 1 } : {};
    const full = { ...body, files };
    posts.push(await write(ctx, 'bob', chat, 'message', full, extra));
  }
  const pin = (post) =>
    write(ctx, 'bob', chat, 'pin', { at: 1 }, { target: post.opId });
  await pin(posts[0]);
  await pin(posts[90]);
  const device = await deviceOf(t, ctx, 'alice', 'a');
  const { api } = device.lists;
  await loaded(device, chat, (page) => page.items.length > 0);
  const copy = device.storage.entryCopy('chat-entry', chat);
  const head = await ctx.node.chats.get(chat).log.head();
  const entries = await ctx.node.entries(chat);
  for (let end = entries.length; end > 0; end -= 20) {
    await copy.store({ head, entries: entries.slice(Math.max(0, end - 20)) });
  }
  await api.pins({ chat });
  device.client.active = false;
  return { chat, api, posts, device, copy };
};

test('a search reaches the first of many large posts', async (t) => {
  const { chat, api, posts } = await largeFeed(t);
  const { items } = await api.search({ chat, text: 'post 0 ' });
  assert.deepEqual(
    items.map((item) => item.opId),
    [posts[0].opId],
  );
});

test('offline files of many large posts are all listed', async (t) => {
  const { chat, api, posts } = await largeFeed(t);
  const found = [];
  let before;
  do {
    const page = await api.files({ chat, before });
    found.push(...page.items.map((item) => item.opId));
    before = page.next;
  } while (before !== 0);
  assert.deepEqual(found, [posts[0].opId]);
});

test('offline pins far apart among large posts are all shown', async (t) => {
  const { chat, api, posts } = await largeFeed(t);
  const { items } = await api.pins({ chat });
  assert.deepEqual(
    items.map((item) => item.opId).toSorted(),
    [posts[0].opId, posts[90].opId].toSorted(),
  );
});
