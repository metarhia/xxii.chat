'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: pause } = require('node:timers/promises');
const { randomBytes } = require('node:crypto');

const build = require('./fixtures/multi-device/account-build.js');
const { createChatNode } = require('./fixtures/chat-node.js');
const { createUntil } = require('./fakes.js');

const STATIC = '../application/static/';
const DATA_KEYS = ['xxii-protected-state', 'xxii-protected-bodies'];
const WAIT_MS = 5000;
const ACCOUNT_PAGE = 256;
const LARGE_SIZE = 1000;
const ADD_PAGE = 250;
const KEYS_PAGE = 256;
const LARGE_WAIT_MS = 60000;

const until = createUntil({ waitMs: WAIT_MS, stepMs: 10 });

const sizeOf = (value) => JSON.stringify(value ?? null).length;

const createMeter = () => ({ calls: [] });

const metered =
  (meter, name, task) =>
  async (args, ...rest) => {
    const result = await task(args, ...rest);
    const bytes = sizeOf(args) + sizeOf(result);
    meter.calls.push({ name, bytes });
    return result;
  };

const meteredApi = (meter, api) => {
  const wrapped = { ...api };
  for (const name of Object.keys(api)) {
    if (name === 'on' || name === 'off') continue;
    wrapped[name] = metered(meter, `chats/${name}`, api[name]);
  }
  return wrapped;
};

const summaryOf = (calls) => {
  const counts = {};
  let bytes = 0;
  for (const call of calls) {
    counts[call.name] = (counts[call.name] ?? 0) + 1;
    bytes += call.bytes;
  }
  return { calls: counts, bytes };
};

const splitAtAppend = (calls) => {
  const names = calls.map((call) => call.name);
  const end = names.lastIndexOf('chats/append') + 1;
  const sending = summaryOf(calls.slice(0, end));
  const after = summaryOf(calls.slice(end));
  return { sending, after };
};

const coded = (code) => Object.assign(new Error(code), { code });

const readerOf = (users) => async (userId, after) => {
  const user = Object.values(users).find((item) => item.userId === userId);
  if (user === undefined) throw coded('account/missing');
  const texts = user.texts();
  const periods = user.periods();
  const events = texts.slice(after, after + ACCOUNT_PAGE).map((text, i) => ({
    seq: after + i + 1,
    period: periods[after + i],
    text,
  }));
  const record = { seq: texts.length, head: user.state().head };
  return { record, events };
};

const MODES = {
  closed: 'closed',
  ordinary: 'ordinary',
  second: 'ordinary',
  large: 'closed',
};

const foundingsOf = async (entry, founder) => {
  const chat = {};
  const foundings = new Map();
  for (const [name, mode] of Object.entries(MODES)) {
    const salt = randomBytes(16).toString('base64url');
    const founding = { mode, writers: 'all', founder, salt };
    const scope = `chat:${mode}:${await entry.chatIdOf(founding)}`;
    chat[name] = scope;
    foundings.set(scope, founding);
  }
  return { chat, foundings };
};

const setup = async (t, tags) => {
  const lib = await build.load();
  const entry = await import(`${STATIC}chat-entry.js`);
  const users = {};
  for (const tag of tags) users[tag] = await build.createUser(lib, tag);
  const accounts = new Map(Object.values(users).map((u) => [u.userId, u]));
  const node = await createChatNode({ users: new Map(), accounts });
  t.after(() => node.close());
  const { chat, foundings } = await foundingsOf(entry, users.alice.userId);
  const read = readerOf(users);
  return { lib, entry, users, node, read, chat, foundings };
};

const write = async (ctx, tag, scope, type, body) => {
  const user = ctx.users[tag];
  const device = user.devices.a;
  const made = await ctx.entry.createListEntry({
    scope,
    type,
    body,
    userId: user.userId,
    deviceId: device.deviceId,
    signPrivate: device.keys.signPrivate,
  });
  const result = await ctx.node.store(scope, made.text);
  assert.equal(result.code, '', `${type} by ${tag}`);
  return { opId: made.opId, seq: result.seq };
};

const FILES = {
  claim: async () => {},
  copy: async () => {},
  seal: async () => ({ files: [], blobs: [], parts: 0 }),
  stage: async () => ({ blobs: [], parts: 0 }),
  release: async () => {},
  forget: async () => {},
  want: async () => {},
};

const deviceOf = async (t, ctx, tag, meter = null, requests = null) => {
  const { open } = require('globalstorage');
  const { productSchema } = await import(`${STATIC}storage-schema.js`);
  const { createChatLists } = await import(`${STATIC}chat-lists.js`);
  const { createAccountCache } = await import(`${STATIC}account-cache.js`);
  const { accountStates } = await import(`${STATIC}account-states.js`);
  const user = ctx.users[tag];
  const device = user.devices.a;
  const storage = await open({ memory: true, schema: productSchema });
  for (const id of DATA_KEYS) await storage.keys.loadOrCreate(id, 'data', {});
  const shelf = accountStates(storage);
  const damages = [];
  const read = meter ? metered(meter, 'account/read', ctx.read) : ctx.read;
  const accounts = createAccountCache({
    read,
    load: shelf.load,
    save: shelf.save,
    onDamage: (report) => damages.push(report),
    ownUserId: user.userId,
  });
  const chats = ctx.node.apiFor(user, 'a');
  const client = {
    active: true,
    load: async () => {},
    api: { chats: meter ? meteredApi(meter, chats) : chats },
  };
  const errors = [];
  const lists = createChatLists({
    storage,
    broadcast: () => {},
    client: () => client,
    account: async () => ({ userId: user.userId, deviceId: device.deviceId }),
    signer: async () => ({
      state: user.state(),
      deviceId: device.deviceId,
      signPrivate: device.keys.signPrivate,
    }),
    runtime: async () => ({ signPrivate: device.keys.signPrivate }),
    members: async () => null,
    resolve: async () => null,
    contacts: { peerMembers: async () => null, mode: () => 'open' },
    files: ctx.files ?? FILES,
    report: (error) => errors.push(error),
    accounts,
    pairOf: (number) => user.pairOf(number),
    requests,
    blockOf: ctx.blockOf?.[tag],
  });
  await lists.start();
  t.after(async () => {
    await lists.close();
    await storage.close();
  });
  return { lists, errors, damages, client };
};

const text = (content) => ({ content, nick: 'n', timestamp: 1 });

const as = (ctx, tag, role) => ({ userId: ctx.users[tag].userId, role });

const ownerOf = (ctx, chat) => ({
  add: [as(ctx, 'alice', 'owner')],
  remove: [],
  founding: ctx.foundings.get(chat),
});

const founding = (ctx, chat, roles) => ({
  prior: 0,
  add: roles
    .map(([tag, role]) => as(ctx, tag, role))
    .sort((a, b) => (a.userId < b.userId ? -1 : 1)),
  remove: [],
  founding: ctx.foundings.get(chat),
});

const shown = async (device, chat, content) => {
  let page = null;
  try {
    await until(async () => {
      page = await device.lists.api.page({ chat });
      return page.items.some((item) => item.body?.content === content);
    }, `${content} in ${chat}`);
  } catch (error) {
    const items = page?.items.map((i) => `${i.seq}:${i.type}:${i.code}`);
    const errors = device.errors.map((e) => e.code ?? e.message);
    console.log(JSON.stringify({ items, errors }));
    throw error;
  }
  return page;
};

test('a message in a closed group goes with a new key', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const roles = [
    ['alice', 'owner'],
    ['bob', 'member'],
  ];
  const first = founding(ctx, ctx.chat.closed, roles);
  await write(ctx, 'alice', ctx.chat.closed, 'members', first);
  const alice = await deviceOf(t, ctx, 'alice');
  const bob = await deviceOf(t, ctx, 'bob');
  await until(async () => {
    const page = await alice.lists.api.page({ chat: ctx.chat.closed });
    return page.head.seq === 1;
  }, 'the roster on the sending device');
  await alice.lists.api.send({
    chat: ctx.chat.closed,
    type: 'message',
    body: text('hello'),
  });
  await shown(bob, ctx.chat.closed, 'hello');
  const stored = await ctx.node.entries(ctx.chat.closed);
  const parsed = stored.map((item) => ctx.node.parsed(item));
  assert.deepEqual(
    parsed.map((item) => item.header.type),
    ['members', 'keys', 'message'],
  );
  const keys = parsed[1].body;
  const accounts = keys.envelopes.map((item) => item[0]);
  const ids = [ctx.users.alice.userId, ctx.users.bob.userId].sort();
  assert.deepEqual(accounts, ids);
  assert.equal(parsed[2].header.key, keys.commit);
  assert.deepEqual(bob.damages, []);
  const codes = alice.errors.concat(bob.errors).map((e) => e.code ?? e.message);
  assert.deepEqual(codes, []);
});

const addsOf = (ctx, tags) =>
  tags
    .map((tag) => as(ctx, tag, 'member'))
    .sort((a, b) => (a.userId < b.userId ? -1 : 1));

const foundLarge = async (ctx, tags) => {
  let prior = 0;
  for (let i = 0; i < tags.length; i += ADD_PAGE) {
    const add = addsOf(ctx, tags.slice(i, i + ADD_PAGE));
    if (i === 0) add.push(as(ctx, 'alice', 'owner'));
    add.sort((a, b) => (a.userId < b.userId ? -1 : 1));
    const body = { prior, add, remove: [] };
    if (i === 0) body.founding = ctx.foundings.get(ctx.chat.large);
    const written = await write(ctx, 'alice', ctx.chat.large, 'members', body);
    prior = written.seq;
  }
  return prior;
};

const timed = async (ctx, device, meter, content) => {
  meter.calls.length = 0;
  const before = (await ctx.node.entries(ctx.chat.large)).length;
  const started = performance.now();
  const body = text(content);
  await device.lists.api.send({ chat: ctx.chat.large, type: 'message', body });
  const isStored = async () => {
    const stored = await ctx.node.entries(ctx.chat.large);
    const types = stored.slice(before).map((e) => ctx.node.parsed(e));
    return types.some((item) => item.header.type === 'message');
  };
  await until(isStored, content, LARGE_WAIT_MS);
  const ms = Math.round(performance.now() - started);
  const isLearned = async () => {
    const { after } = splitAtAppend(meter.calls);
    return (after.calls['chats/read'] ?? 0) > 0;
  };
  await until(isLearned, `${content} read back`, LARGE_WAIT_MS);
  await pause(50);
  return { ...splitAtAppend(meter.calls), ms };
};

const fileOf = (key) => ({
  blob: 'a'.repeat(64),
  key,
  details: 'd'.repeat(64),
  name: 'clip.mp4',
  mime: 'video/mp4',
  size: 3,
});

const filesFor = (ctx, sealed, open) => {
  const itemOf = (chat) => (chat === ctx.chat.closed ? sealed : open);
  const blobsOf = (chat) => [itemOf(chat).blob, itemOf(chat).details];
  const sealedOf = (chat) => {
    const blobs = blobsOf(chat);
    return { files: [itemOf(chat)], blobs, parts: blobs.length };
  };
  const stagedOf = (chat) => {
    const blobs = blobsOf(chat);
    return { blobs, parts: blobs.length };
  };
  return {
    ...FILES,
    seal: async (chat) => sealedOf(chat),
    stage: async (chat) => stagedOf(chat),
  };
};

test('a received file opens with the key its entry names', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const { b64u } = await import(`${STATIC}canonical.js`);
  const fileKey = new Uint8Array(32).fill(9);
  const sealed = fileOf(b64u(fileKey));
  ctx.files = filesFor(ctx, sealed, fileOf(''));
  const roles = [
    ['alice', 'owner'],
    ['bob', 'member'],
  ];
  for (const chat of [ctx.chat.closed, ctx.chat.ordinary]) {
    await write(ctx, 'alice', chat, 'members', founding(ctx, chat, roles));
  }
  const alice = await deviceOf(t, ctx, 'alice');
  const bob = await deviceOf(t, ctx, 'bob');
  const sendFile = async (chat) => {
    const isKnown = async () => {
      const page = await alice.lists.api.page({ chat });
      return page.head.seq >= 1;
    };
    await until(isKnown, `the roster of ${chat}`);
    const body = text(`a file in ${chat}`);
    const files = [{ local: 'clip' }];
    const message = { chat, type: 'message', body, files };
    const { opId } = await alice.lists.api.send(message);
    await shown(bob, chat, body.content);
    return opId;
  };
  const closedOp = await sendFile(ctx.chat.closed);
  const { fileKeyOf } = bob.lists;
  assert.deepEqual(
    await fileKeyOf(ctx.chat.closed, closedOp, sealed.blob),
    fileKey,
  );
  const openOp = await sendFile(ctx.chat.ordinary);
  const open = await fileKeyOf(ctx.chat.ordinary, openOp, sealed.blob);
  assert.deepEqual(open, new Uint8Array(0));
  assert.equal(
    await fileKeyOf(ctx.chat.closed, closedOp, sealed.details),
    null,
  );
  assert.equal(
    await fileKeyOf(ctx.chat.closed, 'A'.repeat(22), sealed.blob),
    null,
  );
  assert.equal(await fileKeyOf(ctx.chat.closed, openOp, sealed.blob), null);
  assert.equal(await fileKeyOf('personal:x', closedOp, sealed.blob), null);
  const codes = alice.errors.concat(bob.errors).map((e) => e.code ?? e.message);
  assert.deepEqual(codes, []);
});

test('a second message in a large group sends only the append', async (t) => {
  const others = Array.from({ length: LARGE_SIZE - 1 }, (_, i) => `m${i}`);
  const ctx = await setup(t, ['alice', ...others]);
  const head = await foundLarge(ctx, others);
  const meter = createMeter();
  const alice = await deviceOf(t, ctx, 'alice', meter);
  await until(
    async () => {
      const page = await alice.lists.api.page({ chat: ctx.chat.large });
      return page.head.seq === head;
    },
    'the roster of the large group',
    LARGE_WAIT_MS,
  );
  const first = await timed(ctx, alice, meter, 'first');
  const second = await timed(ctx, alice, meter, 'second');
  t.diagnostic(`first message: ${JSON.stringify(first)}`);
  t.diagnostic(`second message: ${JSON.stringify(second)}`);
  assert.deepEqual(second.sending.calls, { 'chats/append': 1 });
  assert.deepEqual(second.after.calls, { 'chats/read': 1 });
  const pages = Math.ceil(LARGE_SIZE / KEYS_PAGE);
  assert.equal(first.sending.calls['chats/keys'], pages);
  assert.equal(first.sending.calls['account/read'], LARGE_SIZE - 1);
  const stored = await ctx.node.entries(ctx.chat.large);
  const parsed = stored.map((item) => ctx.node.parsed(item));
  const keys = parsed.filter((item) => item.header.type === 'keys');
  assert.equal(keys.length, 1);
  assert.equal(keys[0].body.envelopes.length, LARGE_SIZE);
  const messages = parsed.filter((item) => item.header.type === 'message');
  const named = messages.map((item) => item.header.key);
  assert.deepEqual(named, [keys[0].body.commit, keys[0].body.commit]);
  assert.deepEqual(alice.damages, []);
  assert.deepEqual(
    alice.errors.map((e) => e.code ?? e.message),
    [],
  );
});

test('a group founded on the device keeps its name', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const alice = await deviceOf(t, ctx, 'alice');
  const bob = await deviceOf(t, ctx, 'bob');
  const send = (type, body) =>
    alice.lists.api.send({ chat: ctx.chat.closed, type, body });
  await send('members', ownerOf(ctx, ctx.chat.closed));
  await send('about', { name: 'Vault' });
  await until(async () => {
    const page = await alice.lists.api.page({ chat: ctx.chat.closed });
    return page.head.seq >= 1;
  }, 'the founding on the node');
  await send('members', { add: [as(ctx, 'bob', 'member')], remove: [] });
  await send('message', text('named'));
  await shown(bob, ctx.chat.closed, 'named');
  await pause(200);
  const stored = await ctx.node.entries(ctx.chat.closed);
  const types = stored.map((item) => ctx.node.parsed(item).header.type);
  assert.ok(types.includes('about'), JSON.stringify(types));
  const named = async (device) => {
    const { items } = await device.lists.api.summary({
      chats: [ctx.chat.closed],
    });
    return items[0]?.about?.name ?? '';
  };
  const isNamed = (device) => async () => {
    const name = await named(device);
    return name === 'Vault';
  };
  await until(isNamed(alice), 'the name');
  const isResealed = async () => {
    const entries = await ctx.node.entries(ctx.chat.closed);
    const isAbout = (item) => ctx.node.parsed(item).header.type === 'about';
    return entries.filter(isAbout).length === 2;
  };
  await until(isResealed, 'the about for bob');
  await ctx.node.tellHead(ctx.chat.closed, ctx.users.bob, 'a');
  await until(isNamed(bob), 'the name on bob');
  const codes = alice.errors.concat(bob.errors).map((e) => e.code ?? e.message);
  assert.deepEqual(codes, []);
});

test('a message queued before an addition is not sealed for it', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const roles = [['alice', 'owner']];
  const first = founding(ctx, ctx.chat.closed, roles);
  await write(ctx, 'alice', ctx.chat.closed, 'members', first);
  const alice = await deviceOf(t, ctx, 'alice');
  await until(async () => {
    const page = await alice.lists.api.page({ chat: ctx.chat.closed });
    return page.head.seq === 1;
  }, 'the roster on the sending device');
  alice.client.active = false;
  const send = (type, body) =>
    alice.lists.api.send({ chat: ctx.chat.closed, type, body });
  await send('message', text('before bob'));
  await send('members', { add: [as(ctx, 'bob', 'member')], remove: [] });
  await send('message', text('after bob'));
  alice.client.active = true;
  await alice.lists.reconnected();
  const sealedFor = new Map();
  await until(async () => {
    const stored = await ctx.node.entries(ctx.chat.closed);
    for (const item of stored) {
      const parsed = ctx.node.parsed(item);
      const { type, key } = parsed.header;
      if (type === 'keys') {
        const ids = parsed.body.envelopes.map((envelope) => envelope[0]);
        sealedFor.set(parsed.body.commit, ids);
      }
      if (type === 'message') sealedFor.set(parsed.header.opId, key);
    }
    return stored.length >= 6;
  }, 'both messages on the node');
  const stored = await ctx.node.entries(ctx.chat.closed);
  const parsed = stored.map((item) => ctx.node.parsed(item));
  const types = parsed.map((item) => item.header.type);
  assert.deepEqual(types, [
    'members',
    'keys',
    'message',
    'members',
    'keys',
    'message',
  ]);
  const readers = (item) => sealedFor.get(item.header.key);
  assert.deepEqual(readers(parsed[2]), [ctx.users.alice.userId]);
  const both = [ctx.users.alice.userId, ctx.users.bob.userId].sort();
  assert.deepEqual(readers(parsed[5]), both);
  assert.deepEqual(
    alice.errors.map((e) => e.code ?? e.message),
    [],
  );
});

test('an added member reads the name without a walk of heads', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const alice = await deviceOf(t, ctx, 'alice');
  const bob = await deviceOf(t, ctx, 'bob');
  const send = (type, body) =>
    alice.lists.api.send({ chat: ctx.chat.closed, type, body });
  await send('members', ownerOf(ctx, ctx.chat.closed));
  await send('about', { name: 'Vault' });
  await send('members', { add: [as(ctx, 'bob', 'member')], remove: [] });
  await send('message', text('named'));
  await shown(bob, ctx.chat.closed, 'named');
  const named = async (device) => {
    const { items } = await device.lists.api.summary({
      chats: [ctx.chat.closed],
    });
    const name = items[0]?.about?.name ?? '';
    return name === 'Vault';
  };
  await until(() => named(alice), 'the name on alice', 3000);
  const isRepaired = async () => {
    const stored = await ctx.node.entries(ctx.chat.closed);
    const types = stored.map((item) => ctx.node.parsed(item).header.type);
    return types.lastIndexOf('about') > types.indexOf('message');
  };
  await until(isRepaired, 'the about for bob', 3000);
  await ctx.node.tellHead(ctx.chat.closed, ctx.users.bob, 'a');
  await until(() => named(bob), 'the name on bob', 3000);
});

// Alice founds a group, names it, adds bob and writes in it
const foundFor = async (ctx, alice, chat, name) => {
  const send = (type, body) => alice.lists.api.send({ chat, type, body });
  await send('members', ownerOf(ctx, chat));
  await send('about', { name });
  await send('members', { add: [as(ctx, 'bob', 'member')], remove: [] });
  await send('message', text(`in ${name}`));
  const isStored = async () => {
    const stored = await ctx.node.entries(chat);
    const types = stored.map((item) => ctx.node.parsed(item).header.type);
    return types.includes('message');
  };
  await until(isStored, `the founding of ${name}`);
};

const askersOf = (limit = undefined) => {
  const accepted = new Map();
  const acceptedOf = async (chat) => accepted.get(chat) ?? 0;
  return { accepted, requests: { acceptedOf, limit } };
};

const listedOf = async (device, chat) => {
  const { items } = await device.lists.api.summary({});
  return items.find((item) => item.chat === chat) ?? null;
};

test('a group of a stranger is read only after it is accepted', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const alice = await deviceOf(t, ctx, 'alice');
  const asked = askersOf();
  const bob = await deviceOf(t, ctx, 'bob', null, asked.requests);
  await foundFor(ctx, alice, ctx.chat.ordinary, 'Square');
  const before = ctx.node.calls.length;
  await bob.lists.reconnected();
  const request = await listedOf(bob, ctx.chat.ordinary);
  assert.equal(request.by, ctx.users.alice.userId);
  assert.ok(request.since > 0);
  assert.equal(request.about?.name, 'Square');
  const page = await bob.lists.api.page({ chat: ctx.chat.ordinary });
  assert.equal(page.items.length, 0);
  const isBob = (call) => call.caller.userId === ctx.users.bob.userId;
  const calls = ctx.node.calls.slice(before).filter(isBob);
  const inGroup = calls.filter((call) => call.args?.chat === ctx.chat.ordinary);
  const isOne = (call) => call.method === 'read' && call.args.limit === 1;
  assert.ok(inGroup.length <= 2, JSON.stringify(inGroup));
  assert.ok(inGroup.every(isOne), JSON.stringify(inGroup));
  asked.accepted.set(ctx.chat.ordinary, request.since);
  await bob.lists.requestsChanged();
  await shown(bob, ctx.chat.ordinary, 'in Square');
  const codes = bob.errors.map((e) => e.code ?? e.message);
  assert.deepEqual(codes, []);
});

test('an old acceptance cannot open a new membership', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const alice = await deviceOf(t, ctx, 'alice');
  const asked = askersOf();
  const bob = await deviceOf(t, ctx, 'bob', null, asked.requests);
  const chat = ctx.chat.ordinary;
  await foundFor(ctx, alice, chat, 'Square');
  asked.accepted.set(chat, 1);
  await bob.lists.reconnected();
  const request = await listedOf(bob, chat);
  assert.ok(request.since > 1);
  assert.equal(request.waiting, true);
  assert.deepEqual((await bob.lists.api.page({ chat })).items, []);
  asked.accepted.set(chat, request.since);
  await bob.lists.requestsChanged();
  await shown(bob, chat, 'in Square');
});

test('requests beyond the limit wait until one is decided', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const alice = await deviceOf(t, ctx, 'alice');
  const asked = askersOf(1);
  const bob = await deviceOf(t, ctx, 'bob', null, asked.requests);
  await foundFor(ctx, alice, ctx.chat.ordinary, 'Square');
  await foundFor(ctx, alice, ctx.chat.second, 'Second');
  await bob.lists.reconnected();
  const first = await listedOf(bob, ctx.chat.ordinary);
  const second = await listedOf(bob, ctx.chat.second);
  assert.equal([first, second].filter((item) => item !== null).length, 1);
  const kept = first ?? second;
  asked.accepted.set(kept.chat, kept.since);
  await bob.lists.requestsChanged();
  await bob.lists.reconnected();
  const other = kept === first ? ctx.chat.second : ctx.chat.ordinary;
  const waiting = await listedOf(bob, other);
  assert.equal(waiting?.by, ctx.users.alice.userId);
  const page = await bob.lists.api.page({ chat: other });
  assert.equal(page.items.length, 0);
});

test('a group whose adder is stored here is not held', async () => {
  const chat = 'chat:ordinary:requestsHeldScopeAbcdA';
  const { createChatRequests } = await import(`${STATIC}chat-requests.js`);
  const stored = new Set();
  const pending = [];
  const learnBy = () =>
    new Promise((resolve) => {
      pending.push(resolve);
    });
  const requests = createChatRequests({
    acceptedOf: async () => 0,
    learnBy,
    storedAt: async (chat, seq) => (stored.has(seq) ? { seq } : null),
  });
  const current = { userId: 'me', requests: new Map(), shown: new Set() };
  const head = { chat, role: 'owner', since: 1, by: '' };
  const isHeld = () => requests.isHeld(current, chat);
  const learning = async () => {
    await until(async () => pending.length > 0, 'the adder asked');
    pending.shift()('me');
  };
  stored.add(1);
  const founded = requests.stateOf(current, head, true);
  await until(async () => pending.length > 0, 'the adder asked');
  assert.equal(isHeld(), false);
  await learning();
  assert.equal(await founded, 'open');
  stored.clear();
  const asked = requests.stateOf(current, head, true);
  await until(async () => pending.length > 0, 'the adder asked');
  assert.equal(isHeld(), true);
  const append = { chat, entries: [] };
  const read = { chat, after: 3, limit: 1 };
  assert.equal(requests.isAllowed(current, 'append', append), true);
  assert.equal(requests.isAllowed(current, 'read', read), false);
  await learning();
  assert.equal(await asked, 'open');
  assert.equal(isHeld(), false);
});

const directOf = (ctx) => {
  const ids = [ctx.users.alice.userId, ctx.users.bob.userId].sort();
  return `direct:${ids.join('_')}`;
};

const blockerOf = (blocked) => async (chat) =>
  blocked.has(chat) ? 'chat/blocked' : '';

const sendText = (device, chat, content) =>
  device.lists.api.send({ chat, type: 'message', body: text(content) });

const typedIn = async (ctx, chat, type) => {
  const stored = await ctx.node.entries(chat);
  const parsed = stored.map((item) => ctx.node.parsed(item));
  return parsed.filter((item) => item.header.type === type);
};

const storedCount = async (ctx, chat, count) => {
  const isStored = async () => {
    const messages = await typedIn(ctx, chat, 'message');
    return messages.length === count;
  };
  await until(isStored, `${count} messages on the node`);
};

const readOn = async (ctx, bob, chat, content) => {
  await ctx.node.tellHead(chat, ctx.users.bob, 'a');
  return shown(bob, chat, content);
};

const waitsOf = async (device, chat, content) => {
  const page = await device.lists.api.page({ chat });
  const found = page.items.find((item) => item.body?.content === content);
  return found?.waits ?? '';
};

const codesOf = (alice, bob) =>
  alice.errors.concat(bob.errors).map((e) => e.code ?? e.message);

test('no key goes to a blocked contact whose devices changed', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const chat = directOf(ctx);
  const blocked = new Set();
  ctx.blockOf = { alice: blockerOf(blocked) };
  const alice = await deviceOf(t, ctx, 'alice');
  const bob = await deviceOf(t, ctx, 'bob');
  await sendText(alice, chat, 'before');
  await storedCount(ctx, chat, 1);
  await readOn(ctx, bob, chat, 'before');
  blocked.add(chat);
  await alice.lists.blocksChanged();
  const contact = ctx.users.bob;
  await contact.add('b');
  await contact.remove('b');
  await alice.lists.accountMoved(contact.userId, contact.state().head);
  const refused = sendText(alice, chat, 'blocked');
  await assert.rejects(refused, { code: 'chat/blocked' });
  await alice.lists.blocksChanged();
  await pause(200);
  assert.equal((await typedIn(ctx, chat, 'keys')).length, 1);
  blocked.delete(chat);
  await alice.lists.blocksChanged();
  await sendText(alice, chat, 'after');
  await storedCount(ctx, chat, 2);
  await readOn(ctx, bob, chat, 'after');
  const keys = await typedIn(ctx, chat, 'keys');
  assert.equal(keys.length, 2);
  const { envelopes } = keys[1].body;
  const own = envelopes.find((item) => item[0] === contact.userId);
  assert.equal(own[1], contact.state().number);
  assert.deepEqual(codesOf(alice, bob), []);
});

test('a message held by a block goes after the block ends', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const chat = directOf(ctx);
  const blocked = new Set();
  ctx.blockOf = { alice: blockerOf(blocked) };
  const alice = await deviceOf(t, ctx, 'alice');
  const bob = await deviceOf(t, ctx, 'bob');
  const isWaiting = (code) => async () => {
    const waits = await waitsOf(alice, chat, 'waited');
    return waits === code;
  };
  alice.client.active = false;
  await sendText(alice, chat, 'waited');
  await until(isWaiting('sync/offline'), 'the sealed message');
  blocked.add(chat);
  await alice.lists.blocksChanged();
  alice.client.active = true;
  await alice.lists.reconnected();
  await until(isWaiting('chat/blocked'), 'the wait for the block');
  await pause(200);
  assert.deepEqual(await ctx.node.entries(chat), []);
  assert.equal(await waitsOf(alice, chat, 'waited'), 'chat/blocked');
  blocked.delete(chat);
  await alice.lists.blocksChanged();
  await storedCount(ctx, chat, 1);
  await readOn(ctx, bob, chat, 'waited');
  assert.deepEqual(codesOf(alice, bob), []);
});

test('a message sent before a block waits for its end', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const chat = directOf(ctx);
  const blocked = new Set();
  ctx.blockOf = { alice: blockerOf(blocked) };
  const alice = await deviceOf(t, ctx, 'alice');
  const bob = await deviceOf(t, ctx, 'bob');
  const { chats } = alice.client.api;
  const { append } = chats;
  let lost = 1;
  chats.append = async (args) => {
    if (lost-- <= 0) return append(args);
    blocked.add(chat);
    throw coded('sync/offline');
  };
  await sendText(alice, chat, 'tried');
  const isBlocked = async () => {
    const waits = await waitsOf(alice, chat, 'tried');
    return waits === 'chat/blocked';
  };
  await alice.lists.reconnected();
  await until(isBlocked, 'the wait for the block');
  await pause(200);
  assert.deepEqual(await ctx.node.entries(chat), []);
  blocked.delete(chat);
  await alice.lists.blocksChanged();
  await storedCount(ctx, chat, 1);
  await readOn(ctx, bob, chat, 'tried');
});

test('files for a blocked contact wait with their entry', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const chat = directOf(ctx);
  const { b64u } = await import(`${STATIC}canonical.js`);
  const item = fileOf(b64u(new Uint8Array(32).fill(4)));
  const blobs = [item.blob, item.details];
  const staged = [];
  ctx.files = {
    ...FILES,
    seal: async () => ({ files: [item], blobs, parts: blobs.length }),
    stage: async (scope) => {
      staged.push(scope);
      return { blobs, parts: blobs.length };
    },
  };
  const blocked = new Set();
  ctx.blockOf = { alice: blockerOf(blocked) };
  const alice = await deviceOf(t, ctx, 'alice');
  const bob = await deviceOf(t, ctx, 'bob');
  alice.client.active = false;
  const body = text('filed');
  const files = [{ local: 'clip' }];
  await alice.lists.api.send({ chat, type: 'message', body, files });
  const isWaiting = (code) => async () => {
    const waits = await waitsOf(alice, chat, 'filed');
    return waits === code;
  };
  await until(isWaiting('sync/offline'), 'the sealed message');
  blocked.add(chat);
  await alice.lists.blocksChanged();
  alice.client.active = true;
  await alice.lists.reconnected();
  await until(isWaiting('chat/blocked'), 'the wait for the block');
  await pause(200);
  assert.deepEqual(staged, []);
  blocked.delete(chat);
  await alice.lists.blocksChanged();
  await storedCount(ctx, chat, 1);
  assert.ok(staged.includes(chat));
  await readOn(ctx, bob, chat, 'filed');
});

test('a send while the block is read waits for it', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const chat = directOf(ctx);
  let state = 'keys/none';
  ctx.blockOf = { alice: async (scope) => (scope === chat ? state : '') };
  const alice = await deviceOf(t, ctx, 'alice');
  const bob = await deviceOf(t, ctx, 'bob');
  await sendText(alice, chat, 'early');
  const isWaiting = async () => {
    const waits = await waitsOf(alice, chat, 'early');
    return waits === 'keys/none';
  };
  await until(isWaiting, 'the wait for the block record');
  state = '';
  await alice.lists.blocksChanged();
  await storedCount(ctx, chat, 1);
  await readOn(ctx, bob, chat, 'early');
  state = 'chat/blocked';
  const refused = sendText(alice, chat, 'refused');
  await assert.rejects(refused, { code: 'chat/blocked' });
});

test('a closed chat of both goes on while one blocks the other', async (t) => {
  const ctx = await setup(t, ['alice', 'bob']);
  const roles = [
    ['alice', 'owner'],
    ['bob', 'member'],
  ];
  const first = founding(ctx, ctx.chat.closed, roles);
  await write(ctx, 'alice', ctx.chat.closed, 'members', first);
  const direct = directOf(ctx);
  ctx.blockOf = { alice: blockerOf(new Set([direct])) };
  const alice = await deviceOf(t, ctx, 'alice');
  const bob = await deviceOf(t, ctx, 'bob');
  await until(async () => {
    const page = await alice.lists.api.page({ chat: ctx.chat.closed });
    return page.head.seq === 1;
  }, 'the roster on the sending device');
  await alice.lists.blocksChanged();
  const refused = sendText(alice, direct, 'direct');
  await assert.rejects(refused, { code: 'chat/blocked' });
  await sendText(alice, ctx.chat.closed, 'in the group');
  await shown(bob, ctx.chat.closed, 'in the group');
  const keys = await typedIn(ctx, ctx.chat.closed, 'keys');
  const readers = keys[0].body.envelopes.map((item) => item[0]);
  assert.ok(readers.includes(ctx.users.bob.userId));
  assert.deepEqual(codesOf(alice, bob), []);
});
