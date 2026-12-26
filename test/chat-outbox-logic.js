'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: pause } = require('node:timers/promises');

const build = require('./fixtures/multi-device/account-build.js');
const { createUntil } = require('./fakes.js');

const STATIC = '../application/static/';
const CLOSED = 'chat:closed:abcdefghijklmnopqrstuA';
const OTHER = 'chat:closed:bbcdefghijklmnopqrstuA';
const ORDINARY = 'chat:ordinary:abcdefghijklmnopqrstuA';
const WAIT_MS = 5000;
const FILE_KEY = 'A'.repeat(43);
const PARTS = 3;
const WRONG_BLOB = '0'.repeat(64);
const BURST = 20;
const CONFLICT = 'chats/conflict';
const ACCOUNTS = 1000;

const until = createUntil({ waitMs: WAIT_MS, stepMs: 5 });

const nodeOf = () => {
  const node = { calls: [], answers: [], online: true, seq: 0 };
  node.before = async () => {};
  node.api = {
    online: () => node.online,
    append: async (chat, ops) => {
      await node.before(chat);
      const parsed = ops.map((text) => JSON.parse(text));
      node.calls.push({ chat, parsed });
      const answer = node.answers.shift();
      if (answer instanceof Error) throw answer;
      const results = parsed.map((entry, i) => {
        const code = answer?.(entry, i) ?? '';
        if (code !== '') return { status: 'refused', seq: 0, code };
        node.seq++;
        return { status: 'stored', seq: node.seq, code: '' };
      });
      return { results, head: { chat, seq: node.seq } };
    },
  };
  return node;
};

const filesOf = () => {
  const files = { seals: [], stages: [], answers: [], newest: null };
  files.api = {
    seal: async (chat, opId, given) => {
      files.seals.push(opId);
      const blob = `${files.seals.length}`.padStart(64, '0');
      const fileOf = ({ name, mime, size }) => {
        const named = { blob, key: FILE_KEY, details: '' };
        return { ...named, name, mime, size };
      };
      files.newest = { blobs: [blob], parts: PARTS };
      return { files: given.map(fileOf), ...files.newest };
    },
    stage: async (chat, opId) => {
      files.stages.push(opId);
      return files.answers.shift() ?? files.newest;
    },
    release: async () => {},
    rebind: async (chat, from, to) => files.rebound.push([from, to]),
  };
  files.rebound = [];
  return files;
};

const worldOf = () => ({
  keys: new Map(),
  given: new Set(),
  refused: [],
  keyError: null,
  prior: 4,
  refreshed: [],
  changes: [],
  files: filesOf(),
  onSealing: async () => {},
});

const makeKey = async (ctx, chat) => {
  const { userId, number } = ctx.alice.state();
  const member = { userId, number, public: ctx.alice.state().public };
  const made = await ctx.lists.makeChatKey(chat, [member]);
  return { commit: made.body.commit, material: made.key, body: made.body };
};

const sealingOf = async (ctx, chat, change) => {
  const { world } = ctx;
  if (world.keyError !== null) throw world.keyError;
  await world.onSealing(chat);
  const known = world.keys.get(chat);
  const isKnown = known !== undefined && change === null;
  const key = isKnown ? known : await makeKey(ctx, chat);
  world.keys.set(chat, key);
  const isGiven = world.given.has(key.commit);
  world.given.add(key.commit);
  const keys = isGiven ? null : key.body;
  return { commit: key.commit, material: key.material, keys };
};

const refuseKey = (world, chat, commit) => {
  world.refused.push(commit);
  if (world.keys.get(chat)?.commit === commit) world.keys.delete(chat);
};

const materialOf = (world, chat, commit) => {
  const key = world.keys.get(chat);
  return key?.commit === commit ? key.material : null;
};

const keysOf = (ctx, chat) => ({
  sealing: (change) => sealingOf(ctx, chat, change),
  refused: (commit) => refuseKey(ctx.world, chat, commit),
  material: async (commit) => materialOf(ctx.world, chat, commit),
});

const knownKey = async (ctx, chat) => {
  const key = await makeKey(ctx, chat);
  ctx.world.keys.set(chat, key);
  ctx.world.given.add(key.commit);
};

const keyIn = (world, chat) => world.keys.get(chat)?.commit ?? '';

const optionsOf = (ctx) => {
  const { alice, node, world, storage } = ctx;
  return {
    storage,
    userId: alice.userId,
    signer: async () => build.senderOf(alice, 'a'),
    seenOf: async () => 0,
    keysOf: async (chat) => keysOf(ctx, chat),
    files: world.files.api,
    node: node.api,
    direct: (item) => world.sent?.push(item),
    changed: (chat) => void world.changes.push(chat),
    stored: () => {},
    refreshChat: async (chat, code) => void world.refreshed.push(code),
    priorOf: async () => world.prior,
  };
};

const setup = async (t) => {
  const lib = await build.load();
  const { open } = require('globalstorage');
  const { productSchema } = await import(`${STATIC}storage-schema.js`);
  const { createChatOutbox } = await import(`${STATIC}chat-outbox.js`);
  const entry = await import(`${STATIC}chat-entry.js`);
  const lists = await import(`${STATIC}list-keys.js`);
  const storage = await open({ memory: true, schema: productSchema });
  t.after(() => storage.close());
  await storage.keys.loadOrCreate('xxii-protected-state', 'data', {});
  const alice = await build.createUser(lib, 'alice');
  await alice.add('b');
  const node = nodeOf();
  const world = worldOf();
  const ctx = { lib, entry, lists, alice, node, world, storage };
  const outboxOf = (extra = {}) =>
    createChatOutbox({ ...optionsOf(ctx), ...extra });
  const outbox = outboxOf();
  await outbox.open();
  t.after(() => outbox.close());
  return { ...ctx, outbox, outboxOf };
};

const opIdOf = (n) => {
  const digits = `${n}`.padStart(21, 'x');
  return `${digits}A`;
};

let counter = 0;

const message = (ctx, content, chat = CLOSED) => ({
  opId: opIdOf(++counter),
  chat,
  type: 'message',
  deviceId: ctx.alice.devices.a.deviceId,
  body: { content, nick: 'A', timestamp: 1 },
});

const withFile = (ctx, content) => {
  const local = opIdOf(++counter);
  const file = { local, name: 'a.png', mime: 'image/png', size: 3 };
  return { ...message(ctx, content), files: [file] };
};

const roster = (ctx, role, chat = CLOSED) => ({
  opId: opIdOf(++counter),
  chat,
  type: 'members',
  deviceId: ctx.alice.devices.a.deviceId,
  body: { add: [{ userId: ctx.alice.userId, role }], remove: [] },
});

const itemIn = (outbox, chat, opId) =>
  outbox.list(chat).find((item) => item.opId === opId);

const stateOf = (outbox, chat, opId) =>
  itemIn(outbox, chat, opId)?.state ?? 'gone';

const isOffline = (outbox, chat, opId) =>
  itemIn(outbox, chat, opId)?.waits === 'sync/offline';

const sentOps = (node) =>
  node.calls.flatMap((call) => call.parsed.map((entry) => entry.opId));

const sealedWith = (outbox, commit) =>
  outbox.offers().some((one) => JSON.parse(one.text).key === commit);

const wideKey = (lib, count) => {
  const { b64u } = lib.canonical;
  const envelopes = [];
  for (let i = 0; i < count; i++) {
    const userId = i.toString(16).padStart(64, '0');
    envelopes.push([userId, 1, 'A'.repeat(43), 'A'.repeat(64)]);
  }
  const commit = b64u(lib.suite.randomBytes(32));
  const body = { commit, envelopes, broken: '' };
  return { commit, material: lib.suite.randomBytes(32), body };
};

test('a refused key is dropped and its items sealed anew', async (t) => {
  const ctx = await setup(t);
  const { node, outbox, world } = ctx;
  const { files } = world;
  node.online = false;
  const item = await outbox.add(withFile(ctx, 'hello'));
  await until(() => outbox.offers().length === 1, 'sealed offline');
  const old = keyIn(world, CLOSED);
  const keys = outbox.list(CLOSED).find((one) => one.type === 'keys');
  files.answers.push({ blobs: [WRONG_BLOB], parts: PARTS });
  node.answers.push((entry) => (entry.type === 'keys' ? 'keys/members' : ''));
  node.online = true;
  outbox.kick();
  await until(() => stateOf(outbox, CLOSED, item.opId) === 'stored', 'sent');
  assert.equal(stateOf(outbox, CLOSED, keys.opId), 'gone');
  assert.deepEqual(world.refused, [old]);
  assert.deepEqual(world.refreshed, ['keys/members']);
  assert.deepEqual(files.seals, [item.opId]);
  const final = node.calls.at(-1).parsed.at(-1);
  assert.equal(final.opId, item.opId);
  assert.equal(final.key, keyIn(world, CLOSED));
  assert.notEqual(final.key, old);
});

test('entry/key seals again up to three times, then fails', async (t) => {
  const ctx = await setup(t);
  const { node, outbox, world } = ctx;
  const refused = (entry) => (entry.type === 'keys' ? '' : 'entry/key');
  for (let i = 0; i < 4; i++) node.answers.push(refused);
  const text = await outbox.add(message(ctx, 'hello'));
  await until(() => stateOf(outbox, CLOSED, text.opId) === 'failed', 'fail');
  assert.equal(node.calls.length, 4);
  assert.deepEqual(world.refreshed, ['entry/key', 'entry/key', 'entry/key']);
  const used = node.calls.map((call) => call.parsed.at(-1).key);
  assert.equal(new Set(used).size, 4);
});

test('without a key sealed items wait and members go', async (t) => {
  const ctx = await setup(t);
  const { node, outbox, world } = ctx;
  world.keyError = Object.assign(new Error('none'), { code: 'keys/none' });
  const text = await outbox.add(message(ctx, 'hello'));
  const members = await outbox.add(roster(ctx, 'owner'));
  await until(() => stateOf(outbox, CLOSED, members.opId) === 'stored', 'sent');
  assert.equal(stateOf(outbox, CLOSED, text.opId), 'pending');
  assert.equal(node.calls[0].parsed[0].body.prior, 4);
  world.keyError = null;
  outbox.kick();
  await until(() => stateOf(outbox, CLOSED, text.opId) === 'stored', 'sent');
});

test('an item waits when its sealing loses the connection', async (t) => {
  const ctx = await setup(t);
  const { outbox, world } = ctx;
  for (const code of ['ETIMEOUT', 'ECONNRESET', 'account/offline']) {
    world.keyError = Object.assign(new Error(code), { code });
    const { opId } = await outbox.add(message(ctx, code));
    await pause(50);
    assert.equal(stateOf(outbox, CLOSED, opId), 'pending', code);
    world.keyError = null;
    outbox.reconnected();
    await until(() => stateOf(outbox, CLOSED, opId) === 'stored', code);
  }
});

test('members takes the newest prior after entry/prior', async (t) => {
  const ctx = await setup(t);
  const { node, outbox, world } = ctx;
  node.answers.push(() => 'entry/prior');
  const members = await outbox.add(roster(ctx, 'owner'));
  const original = world.prior;
  const refresh = world.refreshed;
  world.refreshed = {
    push: (code) => {
      refresh.push(code);
      world.prior = 9;
    },
  };
  await until(() => stateOf(outbox, CLOSED, members.opId) === 'stored', 'sent');
  const priors = node.calls.map((call) => call.parsed[0].body.prior);
  assert.deepEqual(priors, [original, 9]);
  assert.deepEqual(refresh, ['entry/prior']);
});

test('one members entry goes in an append', async (t) => {
  const ctx = await setup(t);
  const { node, outbox } = ctx;
  node.online = false;
  const first = await outbox.add(roster(ctx, 'owner', ORDINARY));
  const text = await outbox.add(message(ctx, 'between', ORDINARY));
  const second = await outbox.add(roster(ctx, 'admin', ORDINARY));
  const isNoted = () => isOffline(outbox, ORDINARY, text.opId);
  await until(isNoted, 'sealed offline');
  node.online = true;
  outbox.kick();
  const isSent = () => stateOf(outbox, ORDINARY, second.opId) === 'stored';
  await until(isSent, 'sent');
  const sent = node.calls.map((call) => call.parsed.map((op) => op.opId));
  assert.deepEqual(sent, [[first.opId, text.opId], [second.opId]]);
});

test('one chat waits for its rate while another goes', async (t) => {
  const ctx = await setup(t);
  const { node, outbox } = ctx;
  node.online = false;
  const slow = await outbox.add(message(ctx, 'a', CLOSED));
  const fast = await outbox.add(message(ctx, 'b', OTHER));
  const rated = (entry) => (entry.scope === CLOSED ? 'chats/rate' : '');
  node.answers.push(rated, rated);
  node.online = true;
  outbox.kick();
  await until(() => stateOf(outbox, OTHER, fast.opId) === 'stored', 'other');
  assert.equal(stateOf(outbox, CLOSED, slow.opId), 'pending');
});

test('a wait that falls due in a long pass is not missed', async (t) => {
  const ctx = await setup(t);
  const { node, outbox } = ctx;
  node.online = false;
  const full = await outbox.add(message(ctx, 'a', CLOSED));
  const slow = await outbox.add(message(ctx, 'b', OTHER));
  const disk = (entry) => (entry.scope === CLOSED ? 'chats/disk' : '');
  node.answers.push(disk, disk);
  node.before = async (chat) => {
    if (chat === OTHER) await pause(1500);
  };
  node.online = true;
  outbox.kick();
  await until(() => stateOf(outbox, OTHER, slow.opId) === 'stored', 'slow');
  node.before = async () => {};
  await until(() => stateOf(outbox, CLOSED, full.opId) === 'stored', 'due');
});

test('an item cancelled before its attempt does not go', async (t) => {
  const ctx = await setup(t);
  const { node, storage } = ctx;
  const chat = 'personal:cancelled';
  const ids = [1, 2].map(() => opIdOf(++counter));
  const box = { outbox: null };
  const set = async (id, value, options) => {
    const isFirst = value.opId === ids[0] && value.attempted;
    if (isFirst) await box.outbox.cancel(chat, ids[1]);
    return storage.set(id, value, options);
  };
  const marking = new Proxy(storage, {
    get: (target, name) => {
      if (name === 'set') return set;
      const value = target[name];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const sealer = {
    basisOf: async () => 'basis',
    seal: async (item) => JSON.stringify({ scope: chat, opId: item.opId }),
  };
  node.online = false;
  const scope = 'local:chat-outbox:sealed';
  box.outbox = ctx.outboxOf({ storage: marking, sealer, scope });
  await box.outbox.open();
  t.after(() => box.outbox.close());
  const deviceId = ctx.alice.devices.a.deviceId;
  for (let at = 0; at < ids.length; at++) {
    const target = `contacts:${at}`;
    const opId = ids[at];
    await box.outbox.add({ opId, chat, type: 'set', target, deviceId });
  }
  node.online = true;
  box.outbox.kick();
  const isSent = () => stateOf(box.outbox, chat, ids[0]) === 'stored';
  await until(isSent, 'the first item');
  assert.deepEqual(sentOps(node), [ids[0]]);
  assert.equal(stateOf(box.outbox, chat, ids[1]), 'gone');
});

test('an item tells what it waits for when that changes', async (t) => {
  const ctx = await setup(t);
  const { node, outbox, world } = ctx;
  node.online = false;
  const text = await outbox.add(message(ctx, 'hello'));
  const added = world.changes.length;
  const waitsOf = () => itemIn(outbox, CLOSED, text.opId)?.waits;
  const isTold = () =>
    isOffline(outbox, CLOSED, text.opId) && world.changes.length > added;
  await until(isTold, 'offline');
  const told = world.changes.length;
  outbox.kick();
  await pause(50);
  assert.equal(world.changes.length, told);
  node.answers.push(() => 'chats/disk');
  node.online = true;
  outbox.kick();
  await until(() => waitsOf() === 'chats/disk', 'no room');
  assert.equal(stateOf(outbox, CLOSED, text.opId), 'pending');
  outbox.reconnected();
  await until(() => stateOf(outbox, CLOSED, text.opId) === 'stored', 'sent');
  assert.equal(waitsOf(), '');
  assert.equal(node.calls.length, 2);
});

test('a delete far in the future counts as due', async (t) => {
  const ctx = await setup(t);
  const { outbox } = ctx;
  const target = message(ctx, 'x');
  await outbox.add(target);
  await until(() => stateOf(outbox, CLOSED, target.opId) === 'stored', 'sent');
  const removal = await outbox.add({
    opId: opIdOf(++counter),
    chat: CLOSED,
    type: 'delete',
    target: target.opId,
    deviceId: ctx.alice.devices.a.deviceId,
    body: { at: 1 },
    notBefore: Date.now() + 3 * 3600000,
  });
  await until(() => stateOf(outbox, CLOSED, removal.opId) === 'stored', 'due');
  const soon = await outbox.add({
    opId: opIdOf(++counter),
    chat: CLOSED,
    type: 'delete',
    target: target.opId,
    deviceId: ctx.alice.devices.a.deviceId,
    body: { at: 2 },
    notBefore: Date.now() + 30000,
  });
  await pause(50);
  assert.equal(stateOf(outbox, CLOSED, soon.opId), 'pending');
});

test('an outbox started again seals its waiting items anew', async (t) => {
  const ctx = await setup(t);
  const { node, outbox, world } = ctx;
  node.online = false;
  const text = await outbox.add(message(ctx, 'after a restart'));
  await until(() => outbox.offers().length === 1, 'sealed offline');
  const old = keyIn(world, CLOSED);
  outbox.close();
  world.keys.delete(CLOSED);
  node.online = true;
  const again = ctx.outboxOf();
  await again.open();
  t.after(() => again.close());
  again.kick();
  await until(() => stateOf(again, CLOSED, text.opId) === 'stored', 'sent');
  assert.equal(node.calls.length, 1);
  const sent = node.calls[0].parsed;
  const types = sent.map((entry) => entry.type);
  assert.deepEqual(types, ['keys', 'message']);
  assert.equal(sent[1].key, keyIn(world, CLOSED));
  assert.equal(sent[0].body.commit, sent[1].key);
  assert.notEqual(sent[1].key, old);
});

test('an item that goes round without being sent fails', async (t) => {
  const ctx = await setup(t);
  const { node, outbox, world } = ctx;
  await knownKey(ctx, CLOSED);
  node.online = false;
  const text = await outbox.add(message(ctx, 'round and round'));
  const others = [];
  for (let i = 0; i < BURST; i++) {
    others.push(await outbox.add(message(ctx, `other ${i}`)));
  }
  const isSealed = () => outbox.offers().length === BURST + 1;
  await until(isSealed, 'sealed offline');
  const isStuck = () => stateOf(outbox, CLOSED, text.opId) === 'failed';
  const cancelled = [];
  world.onSealing = async () => {
    const next = others.at(-1 - cancelled.length);
    if (isStuck() || next === undefined) return;
    cancelled.push(next.opId);
    await outbox.cancel(CLOSED, next.opId);
  };
  outbox.kick();
  await until(isStuck, 'fail');
  assert.equal(itemIn(outbox, CLOSED, text.opId).code, 'chat/stuck');
  assert.ok(cancelled.length < others.length);
  world.onSealing = async () => {};
  node.online = true;
  assert.equal(await outbox.retry(CLOSED, text.opId), true);
  await until(() => stateOf(outbox, CLOSED, text.opId) === 'stored', 'sent');
});

test('a burst of adds while a pass seals is stored', async (t) => {
  const ctx = await setup(t);
  const { node, outbox, world } = ctx;
  const added = [];
  world.onSealing = async () => {
    if (added.length >= BURST) return;
    const content = `burst ${added.length}`;
    added.push(await outbox.add(message(ctx, content)));
  };
  const first = await outbox.add(message(ctx, 'first'));
  const isStored = () =>
    added.length === BURST &&
    outbox.list(CLOSED).every((item) => item.state === 'stored');
  await until(isStored, 'all stored');
  const sent = sentOps(node);
  const items = [first].concat(added);
  assert.ok(items.every((item) => sent.includes(item.opId)));
});

test('direct entries go while the first append waits', async (t) => {
  const ctx = await setup(t);
  const { node, outbox, world } = ctx;
  const users = [ctx.alice.userId, 'b'.repeat(64)].sort();
  const chat = `direct:${users.join('_')}`;
  const gate = Promise.withResolvers();
  world.sent = [];
  let appending = false;
  node.before = async () => {
    appending = true;
    await gate.promise;
  };
  const first = await outbox.add(message(ctx, 'first', chat));
  await until(() => appending, 'first append');
  try {
    assert.equal(world.sent[0]?.opId, first.opId);
    const next = await outbox.add(message(ctx, 'next', chat));
    await until(() => world.sent.length === 2, 'second direct entry');
    assert.equal(world.sent[1].opId, next.opId);
    assert.equal(world.sent[0].keys, world.sent[1].keys);
    assert.equal(JSON.parse(world.sent[0].keys).type, 'keys');
  } finally {
    gate.resolve();
  }
  await until(() => node.calls.length === 2, 'both appends');
  const ops = node.calls.flatMap((call) => call.parsed);
  const linked = world.sent.map(({ text }) => JSON.parse(text));
  assert.deepEqual(ops.slice(1), linked);
  await outbox.add(message(ctx, 'group'));
  await until(() => node.calls.length === 3, 'group append');
  assert.equal(world.sent.length, 2);
});

test('own items are sealed without the node and offered', async (t) => {
  const ctx = await setup(t);
  const { node, outbox } = ctx;
  node.online = false;
  const text = await outbox.add(message(ctx, 'offline'));
  const isOffered = () => typeof outbox.offers()[0]?.keys === 'string';
  await until(isOffered, 'sealed offline');
  assert.equal(outbox.offers().length, 1);
  const offered = outbox.offers()[0];
  const sealed = JSON.parse(offered.text);
  const keys = JSON.parse(offered.keys);
  assert.equal(offered.opId, text.opId);
  assert.equal(sealed.opId, text.opId);
  assert.equal(keys.type, 'keys');
  assert.equal(keys.body.commit, sealed.key);
  assert.equal(node.calls.length, 0);
  node.online = true;
  outbox.kick();
  await until(() => stateOf(outbox, CLOSED, text.opId) === 'stored', 'sent');
  const sent = node.calls[0].parsed.map((entry) => entry.opId);
  assert.deepEqual(sent, [keys.opId, text.opId]);
  assert.deepEqual(outbox.offers(), []);
});

test('files are sealed once, offline, and staged first', async (t) => {
  const ctx = await setup(t);
  const { node, outbox, world } = ctx;
  const { files } = world;
  node.online = false;
  const item = await outbox.add(withFile(ctx, 'with a file'));
  const isSealedNow = () => sealedWith(outbox, keyIn(world, CLOSED));
  await until(isSealedNow, 'sealed offline');
  assert.deepEqual(files.stages, []);
  const first = keyIn(world, CLOSED);
  world.keys.delete(CLOSED);
  outbox.kick();
  const isResealed = () => isSealedNow() && keyIn(world, CLOSED) !== first;
  await until(isResealed, 'sealed with the new key');
  assert.deepEqual(files.seals, [item.opId]);
  const offered = JSON.parse(outbox.offers()[0].text);
  assert.deepEqual(offered.blobs, files.newest.blobs);
  files.answers.push({ blobs: [WRONG_BLOB], parts: PARTS });
  node.online = true;
  outbox.kick();
  await until(() => files.stages.length === 1, 'staged');
  await pause(50);
  assert.equal(sentOps(node).includes(item.opId), false);
  files.answers.push({ blobs: files.newest.blobs, parts: PARTS + 1 });
  outbox.reconnected();
  await until(() => files.stages.length === 2, 'staged again');
  await pause(50);
  assert.equal(sentOps(node).includes(item.opId), false);
  outbox.reconnected();
  await until(() => stateOf(outbox, CLOSED, item.opId) === 'stored', 'sent');
  assert.equal(files.stages.length, 3);
  const final = node.calls.at(-1).parsed.at(-1);
  assert.equal(final.opId, item.opId);
  assert.deepEqual(final.blobs, files.newest.blobs);
});

test('the parts of sealed files are in the signed header', async (t) => {
  const ctx = await setup(t);
  const { node, outbox, world, entry, alice } = ctx;
  node.online = false;
  const input = withFile(ctx, 'parts');
  await outbox.add(input);
  const isSealed = () => outbox.offers().some((one) => one.opId === input.opId);
  await until(isSealed, 'sealed offline');
  const item = itemIn(outbox, CLOSED, input.opId);
  const parsed = entry.readEntry(item.text);
  assert.equal(parsed.header.parts, PARTS);
  assert.deepEqual(parsed.header.blobs, world.files.newest.blobs);
  await entry.verifyListEntry(parsed, alice.state(), 1);
});

test('items of a linked device are kept as it offers them', async (t) => {
  const ctx = await setup(t);
  const { node, outbox } = ctx;
  const device = ctx.alice.devices.b.deviceId;
  const given = (n, text) => ({
    chat: CLOSED,
    opId: opIdOf(n),
    type: 'message',
    target: '',
    userId: ctx.alice.userId,
    text,
  });
  const first = given(++counter, 'first');
  const second = given(++counter, 'second');
  await outbox.keep(device, [first, second]);
  const kept = () => outbox.list(CLOSED).map((item) => item.text);
  assert.deepEqual(kept(), ['first', 'second']);
  assert.equal(await outbox.cancel(CLOSED, first.opId), false);
  outbox.kick();
  await pause(50);
  assert.equal(node.calls.length, 0);
  assert.deepEqual(outbox.offers(), []);
  await outbox.keep(device, [{ ...first, text: 'sealed anew' }]);
  assert.deepEqual(kept(), ['sealed anew']);
  const now = Date.now;
  Date.now = () => now() + 8 * 24 * 60 * 60 * 1000;
  try {
    await outbox.expire();
  } finally {
    Date.now = now;
  }
  assert.deepEqual(kept(), []);
});

test('direct frames share the limits of a device across frames', async (t) => {
  const { alice, outbox } = await setup(t);
  const device = alice.devices.b.deviceId;
  const chat = `direct:${alice.userId}_${'f'.repeat(64)}`;
  const give = () => ({
    chat,
    opId: opIdOf(++counter),
    type: 'message',
    target: '',
    userId: alice.userId,
    text: 'given',
  });
  await outbox.keep(device, [{ ...give(), chat: CLOSED }]);
  for (let i = 0; i < 64; i++) {
    const item = give();
    const kept = await outbox.keep(device, [item], 'direct');
    assert.deepEqual(kept, [item.opId]);
  }
  assert.deepEqual(await outbox.keep(device, [give()], 'direct'), []);
  assert.equal(outbox.list(CLOSED).length, 1);
  await outbox.keep(device, []);
  assert.equal(outbox.list(CLOSED).length, 0);
  assert.equal(outbox.list(chat).length, 64);
  await outbox.keep(device, [], 'deny');
  assert.deepEqual(outbox.list(chat), []);
});

test('measure: the outbox holding a key for 1,000 accounts', async (t) => {
  const ctx = await setup(t);
  const { node, outbox, world } = ctx;
  node.online = false;
  global.gc?.();
  const before = process.memoryUsage().heapUsed;
  world.keys.set(CLOSED, wideKey(ctx.lib, ACCOUNTS));
  await outbox.add(message(ctx, 'to many'));
  const isOffered = () => typeof outbox.offers()[0]?.keys === 'string';
  await until(isOffered, 'sealed offline');
  global.gc?.();
  const heap = process.memoryUsage().heapUsed - before;
  const keys = JSON.parse(outbox.offers()[0].keys);
  assert.equal(keys.body.envelopes.length, ACCOUNTS);
  const size = Math.round(heap / 1024);
  t.diagnostic(`outbox heap for a key entry for 1,000 accounts: ${size} KiB`);
});

test('an item cancelled in its last round stays gone', async (t) => {
  const ctx = await setup(t);
  const { node, outbox, world } = ctx;
  await knownKey(ctx, CLOSED);
  node.online = false;
  const text = await outbox.add(message(ctx, 'round and round'));
  const others = [];
  for (let i = 0; i < BURST; i++) {
    others.push(await outbox.add(message(ctx, `other ${i}`)));
  }
  await until(() => outbox.offers().length === BURST + 1, 'sealed');
  const isNoted = (one) => one.waits === 'sync/offline';
  await until(() => outbox.list(CLOSED).every(isNoted), 'noted offline');
  let rounds = 0;
  world.onSealing = async () => {
    rounds++;
    if (rounds < 16) await outbox.cancel(CLOSED, others.at(-rounds).opId);
    else if (rounds === 16) await outbox.cancel(CLOSED, text.opId);
  };
  node.online = true;
  outbox.reconnected();
  await until(() => rounds > 16, 'rounds');
  await pause(100);
  outbox.close();
  const again = ctx.outboxOf();
  await again.open();
  t.after(() => again.close());
  const found = again.list(CLOSED).find((one) => one.opId === text.opId);
  assert.equal(found, undefined);
});

test('a refusal in a long round keeps its own code', async (t) => {
  const ctx = await setup(t);
  const { node, outbox, world } = ctx;
  await knownKey(ctx, CLOSED);
  node.online = false;
  const text = await outbox.add(message(ctx, 'refused'));
  const others = [];
  for (let i = 0; i < BURST; i++) {
    others.push(await outbox.add(message(ctx, `other ${i}`)));
  }
  await until(() => outbox.offers().length === BURST + 1, 'sealed');
  const isNoted = (one) => one.waits === 'sync/offline';
  await until(() => outbox.list(CLOSED).every(isNoted), 'noted offline');
  let rounds = 0;
  world.onSealing = async () => {
    rounds++;
    if (rounds < 16) await outbox.cancel(CLOSED, others.at(-rounds).opId);
  };
  const refusal = Object.assign(new Error('bad'), { code: 'entry/header' });
  node.answers.push(refusal);
  node.online = true;
  outbox.reconnected();
  const isFailed = (one) => one.state === 'failed';
  await until(() => outbox.list(CLOSED).every(isFailed), 'all failed');
  const codes = outbox.list(CLOSED).map((one) => one.code);
  assert.deepEqual([...new Set(codes)], ['entry/header']);
  const found = outbox.list(CLOSED).find((one) => one.opId === text.opId);
  assert.equal(found.code, 'entry/header');
});

test('a conflict keeps the text aside to send under a new id', async (t) => {
  const ctx = await setup(t);
  const { node, outbox, world } = ctx;
  await knownKey(ctx, CLOSED);
  node.answers.push((entry) => (entry.type === 'message' ? CONFLICT : ''));
  const item = await outbox.add(withFile(ctx, 'mine'));
  const taken = item.opId;
  await until(() => item.state === 'failed', 'refused');
  assert.notEqual(item.opId, taken);
  assert.equal(item.code, CONFLICT);
  assert.equal(item.text, '');
  assert.equal(stateOf(outbox, CLOSED, taken), 'gone');
  assert.equal(itemIn(outbox, CLOSED, item.opId), item);
  assert.deepEqual(world.files.rebound, [[taken, item.opId]]);
  assert.equal(await outbox.retry(CLOSED, item.opId), true);
  await until(() => item.state === 'stored', 'sent again');
  assert.equal(sentOps(node).at(-1), item.opId);
  assert.equal(world.files.seals.at(-1), item.opId);
  const other = await outbox.add(message(ctx, 'confirmed elsewhere'));
  node.online = false;
  await until(() => other.text !== '', 'sealed');
  assert.equal(await outbox.conflict(CLOSED, [other.opId]), 1);
  assert.equal(other.state, 'failed');
  assert.equal(other.code, CONFLICT);
});

test('an own change of a deleted target ends without a trace', async (t) => {
  const ctx = await setup(t);
  const { node, outbox } = ctx;
  await knownKey(ctx, CLOSED);
  node.answers.push(() => 'entry/deleted');
  const item = await outbox.add({
    opId: opIdOf(++counter),
    chat: CLOSED,
    type: 'react',
    target: opIdOf(++counter),
    deviceId: ctx.alice.devices.a.deviceId,
    body: { reactions: ['up'] },
  });
  await until(() => node.calls.length === 1, 'refused');
  await until(() => stateOf(outbox, CLOSED, item.opId) === 'gone', 'dropped');
  assert.deepEqual(outbox.list(CLOSED), []);
});

test('a replayed text whose id is taken goes under a new id', async (t) => {
  const ctx = await setup(t);
  const { alice, entry, node, outbox } = ctx;
  await knownKey(ctx, CLOSED);
  const sent = await outbox.add(message(ctx, 'replayed'));
  await until(() => sent.state === 'stored', 'stored');
  const { opId, text } = sent;
  await outbox.confirm(CLOSED, [opId], [1]);
  const lost = { seq: 1, operation: opId, content: { op: text }, hash: 'a' };
  const restore = {
    chat: CLOSED,
    copy: {
      head: async () => lost,
      scan: async () => ({ entries: [lost], next: null }),
    },
    deviceId: alice.devices.a.deviceId,
    check: () => {},
    read: async () => ({ head: { seq: 0 }, entries: [] }),
    find: async () => [],
    parse: async (stored) => entry.readEntry(stored.content.op),
    save: async () => {},
  };
  assert.equal(await outbox.recover(restore), true);
  node.answers.push(() => CONFLICT);
  await outbox.resume(CLOSED);
  const failed = () => outbox.list(CLOSED).find((one) => one.code !== '');
  await until(failed, 'refused');
  const item = failed();
  assert.equal(item.state, 'failed');
  assert.equal(sentOps(node).at(-1), opId);
  assert.notEqual(item.opId, opId);
  assert.equal(item.text, '');
  assert.equal(item.body.content, 'replayed');
  assert.equal(await outbox.retry(CLOSED, item.opId), true);
  await until(() => item.state === 'stored', 'sent anew');
  assert.equal(sentOps(node).at(-1), item.opId);
});

test('a guest offer freezes the text before a reply', async (t) => {
  const ctx = await setup(t);
  const { alice, node, outboxOf } = ctx;
  const chat = `direct:${[alice.userId, 'e'.repeat(64)].sort().join('_')}`;
  const given = [];
  const outbox = outboxOf({
    remote: () => 'other',
    offer: async (item) => given.push(item.text),
  });
  t.after(outbox.close);
  node.online = false;
  const first = await outbox.add(message(ctx, 'offline', chat));
  await until(() => isOffline(outbox, chat, first.opId), 'sealed offline');
  assert.deepEqual(
    given.map((s) => JSON.parse(s).type),
    ['keys', 'message'],
  );
  assert.equal(await outbox.cancel(chat, first.opId), false);
  node.answers.push((entry) => (entry.type === 'keys' ? '' : 'entry/key'));
  node.online = true;
  outbox.reconnected();
  await until(() => first.state === 'failed', 'an obsolete key');
  assert.equal(first.text, given[1]);
  await outbox.retry(chat, first.opId);
  await until(() => first.state === 'stored', 'repeated');
  assert.equal(first.text, given[1]);
});

test('a repeated contact text stands and goes home once', async (t) => {
  const { alice, node, outboxOf } = await setup(t);
  const userId = 'e'.repeat(64);
  const chat = `direct:${[alice.userId, userId].sort().join('_')}`;
  const from = 'a'.repeat(64);
  const outbox = outboxOf({ remote: () => 'other' });
  t.after(outbox.close);
  const opId = opIdOf(++counter);
  const text = JSON.stringify({ type: 'message', opId });
  const item = { chat, userId, type: 'message', opId, text };
  node.online = false;
  assert.deepEqual(await outbox.keep(from, [item], 'direct'), [opId]);
  const conflict = { ...item, text: `${text} ` };
  assert.deepEqual(await outbox.keep(from, [conflict], 'direct'), []);
  assert.deepEqual(await outbox.keep(from, [item], 'direct'), [opId]);
  node.online = true;
  outbox.reconnected();
  await until(() => node.calls.length === 1, 'brought home');
  assert.deepEqual(sentOps(node), [opId]);
});

test('files of a contact are placed once at a time', async (t) => {
  const { alice, node, outboxOf } = await setup(t);
  const userId = 'e'.repeat(64);
  const chat = `direct:${[alice.userId, userId].sort().join('_')}`;
  const placed = [];
  const place = (item) => {
    const done = Promise.withResolvers();
    placed.push({ opId: item.opId, ...done });
    return done.promise;
  };
  const outbox = outboxOf({ remote: () => 'other', place });
  t.after(outbox.close);
  const opId = opIdOf(++counter);
  const text = JSON.stringify({ type: 'message', opId });
  const item = { chat, userId, type: 'message', opId, text };
  const missing = () => 'entry/blobs';
  node.answers.push(missing, missing);
  await outbox.keep('a'.repeat(64), [item], 'direct');
  await until(() => placed.length === 1, 'placed');
  await pause(1200);
  outbox.kick();
  await pause(50);
  assert.equal(node.calls.length, 1);
  placed[0].reject(new Error('interrupted'));
  await until(() => placed.length === 2, 'placed anew after a failure');
  placed[1].resolve();
  await until(() => node.calls.length === 3, 'sent with its files');
  assert.deepEqual(sentOps(node), [opId, opId, opId]);
  assert.equal(placed.length, 2);
});

test('few entries of a contact are placed side by side', async (t) => {
  const { alice, node, outboxOf } = await setup(t);
  const userId = 'e'.repeat(64);
  const chat = `direct:${[alice.userId, userId].sort().join('_')}`;
  const placed = [];
  const place = ({ opId }) => {
    const done = Promise.withResolvers();
    placed.push({ opId, ...done });
    return done.promise;
  };
  const outbox = outboxOf({ remote: () => 'other', place });
  t.after(outbox.close);
  const items = [];
  for (let i = 0; i < 5; i++) {
    const opId = opIdOf(++counter);
    const text = JSON.stringify({ type: 'message', opId });
    items.push({ chat, userId, type: 'message', opId, text });
  }
  const refused = new Set();
  const once = ({ opId }) => {
    if (refused.has(opId)) return '';
    refused.add(opId);
    return 'entry/blobs';
  };
  node.answers.push(...Array.from({ length: 20 }, () => once));
  await outbox.keep('a'.repeat(64), items, 'direct');
  await until(() => refused.size === 5, 'all refused');
  assert.equal(placed.length, 2);
  await pause(1200);
  assert.equal(sentOps(node).length, 5);
  for (let i = 0; i < 5; i++) {
    placed[i].resolve();
    await until(() => sentOps(node).length === 6 + i, 'sent at once');
    assert.equal(sentOps(node).at(-1), placed[i].opId);
    assert.equal(placed.length, Math.min(5, 3 + i));
  }
});

test('a restored direct chat replays one page at a time', async (t) => {
  const { alice, node, outboxOf, storage } = await setup(t);
  const chat = `direct:${[alice.userId, 'e'.repeat(64)].sort().join('_')}`;
  const make = () => outboxOf({ remote: () => 'other' });
  const outbox = make();
  t.after(outbox.close);
  const entries = [];
  const { userId } = alice;
  const { deviceId } = alice.devices.b;
  for (let seq = 1; seq <= 149; seq++) {
    const opId = opIdOf(++counter);
    const header = { userId, deviceId, scope: chat, opId, type: 'message' };
    const op = JSON.stringify(header);
    entries.push({ seq, operation: opId, content: { op }, hash: 'old' });
  }
  const copy = {
    head: async () => entries.at(-1),
    scan: async ({ before = entries.length + 1, limit }) => {
      assert.equal(limit, 64);
      const from = Math.max(0, before - limit - 1);
      const part = entries.slice(from, before - 1).reverse();
      return { entries: part, next: from > 0 ? from + 1 : null };
    },
  };
  const saved = [];
  const restore = {
    chat,
    copy,
    deviceId: alice.devices.a.deviceId,
    check: () => {},
    read: async () => ({ head: { seq: 0 }, entries: [] }),
    find: async () => [],
    parse: async (entry) => ({
      header: JSON.parse(entry.content.op),
      body: null,
    }),
    save: async (before) => saved.push(before),
  };
  const set = storage.set.bind(storage);
  const interrupted = t.mock.method(storage, 'set', (id, data, options) => {
    if (data.first) throw new Error('interrupted');
    return set(id, data, options);
  });
  await assert.rejects(outbox.recover(restore), /interrupted/);
  interrupted.mock.restore();
  assert.equal(await outbox.recover(restore), true);
  assert.deepEqual(saved, [86, 22, 0]);
  node.online = false;
  await outbox.resume(chat);
  assert.ok(outbox.list(chat).length <= 64);
  outbox.close();
  const again = make();
  t.after(again.close);
  await again.open();
  node.online = true;
  again.reconnected();
  let count = 0;
  while (count < entries.length) {
    const previous = count;
    await until(() => sentOps(node).length > previous, 'another page');
    const items = again.list(chat);
    assert.ok(items.length <= 64);
    await until(() => items.every((item) => item.state === 'stored'), 'stored');
    count += items.length;
    await again.confirm(
      chat,
      items.map((item) => item.opId),
    );
  }
  assert.deepEqual(
    sentOps(node),
    entries.map((entry) => entry.operation),
  );
});

test('a local outage lets guest offers pass a full batch', async (t) => {
  const ctx = await setup(t);
  const { alice, node, outboxOf } = ctx;
  const chat = `direct:${[alice.userId, 'e'.repeat(64)].sort().join('_')}`;
  const offers = [];
  const outbox = outboxOf({
    remote: () => 'other',
    offer: async (item) => offers.push(item.opId),
  });
  t.after(outbox.close);
  node.online = false;
  for (let i = 0; i < 65; i++) {
    const item = await outbox.add(message(ctx, String(i), chat));
    await until(() => offers.includes(item.opId), 'next guest offer');
  }
  assert.equal(offers.length, 66);
});

const LARGE = 'ж'.repeat(65536);
const MESSAGE_BYTES = 4 * 1024 * 1024;

const bytesOf = (parsed) => {
  const ops = parsed.map((entry) => JSON.stringify(entry));
  return Buffer.byteLength(JSON.stringify({ ops }));
};

test('a queue of the largest posts goes in small batches', async (t) => {
  const ctx = await setup(t);
  const { node, outbox } = ctx;
  await knownKey(ctx, CLOSED);
  node.online = false;
  const items = [];
  for (let i = 0; i < 63; i++) {
    items.push(await outbox.add(message(ctx, LARGE)));
  }
  await until(() => isOffline(outbox, CLOSED, items[0].opId), 'offline');
  node.online = true;
  outbox.reconnected();
  const left = () => items.filter((item) => item.state !== 'stored').length;
  while (left() > 0) {
    const count = left();
    await until(() => left() < count, 'the next batch');
  }
  const sizes = node.calls.map(({ parsed }) => bytesOf(parsed));
  assert.ok(Math.max(...sizes) < MESSAGE_BYTES, String(sizes));
  assert.ok(Math.max(...sizes) < 530000, String(sizes));
  assert.deepEqual(
    sentOps(node),
    items.map((item) => item.opId),
  );
});

test('a replay goes on past a page cut by its size', async (t) => {
  const ctx = await setup(t);
  const { alice, node, outbox, entry, storage } = ctx;
  const { open: openStore } = require('globalstorage');
  const { productSchema } = await import(`${STATIC}storage-schema.js`);
  const { deviceId, keys } = alice.devices.a;
  node.online = false;
  const log = storage.entryLog('chat-entry', ORDINARY);
  const home = await openStore({ memory: true, schema: productSchema });
  t.after(() => home.close());
  const copy = home.entryCopy('chat-entry', ORDINARY);
  for (let i = 0; i < 80; i++) {
    const opId = opIdOf(++counter);
    const made = await entry.createListEntry({
      scope: ORDINARY,
      userId: alice.userId,
      deviceId,
      signPrivate: keys.signPrivate,
      type: 'message',
      opId,
      target: '',
      seen: 0,
      blobs: [],
      body: { content: LARGE, nick: 'A', timestamp: 1 },
    });
    const content = { op: made.text, shown: i + 1 };
    await log.append([{ operation: opId, content }]);
    await copy.store(await log.read({ limit: 1 }));
  }
  const saved = [];
  const restore = {
    chat: ORDINARY,
    copy,
    deviceId,
    check: () => {},
    read: async () => ({ head: { seq: 0 }, entries: [] }),
    find: async () => [],
    parse: async (stored) => entry.readEntry(stored.content.op),
    save: async (before) => saved.push(before),
  };
  assert.equal(await outbox.recover(restore), true);
  assert.ok(saved[0] > 17, `first page ends at ${saved[0]}`);
  assert.equal(saved.at(-1), 0);
  await outbox.resume(ORDINARY);
  assert.equal(outbox.list(ORDINARY).length, 80);
});
