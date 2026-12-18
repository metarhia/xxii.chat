'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const gs = require('globalstorage');

const { productSchema } = require('../application/static/storage-schema.js');
const { createKit } = require('./fixtures/multi-device/chats-kit.js');
const { appendOn, foundOn } = require('./fixtures/multi-device/node-client.js');
const harness = require('./harness.js');
const { ORIGIN, startCallServer, connectAs, acceptAccount } = harness;

const STATIC = '../application/static/';
const DATA_KEYS = ['xxii-protected-state', 'xxii-protected-bodies'];
const ACCOUNT_PAGE = 256;
const ROUNDS = Number(process.env.XXII_DELIVERY_ROUNDS || 4);
const LONG = 60;
const ARRIVE_MS = 2000;
const ANSWER_MS = 2000;
const NODE_MS = 10000;
const NODE_POLL_MS = 250;
const JOIN_MS = 20000;

const files = {
  claim: async () => {},
  copy: async () => {},
  seal: async () => ({ files: [], blobs: [] }),
  stage: async () => ({ blobs: [] }),
  release: async () => {},
  forget: async () => {},
  want: async () => {},
};

// The device signs in again with `connect` after the node restarted
const deviceOf = async (t, tag, user, label, modules) => {
  const { createChatLists, createAccountCache, accountStates } = modules;
  const link = { client: null };
  harness.defer(t, () => link.client?.close());
  const connect = async () => {
    link.client = await connectAs(ORIGIN, user, label);
    await link.client.load('account', 'chats', 'periods');
    return link.client;
  };
  const { node } = await (await connect()).api.periods.state();
  const storage = await gs.open({ memory: true, schema: productSchema });
  harness.defer(t, () => storage.close());
  for (const id of DATA_KEYS) await storage.keys.loadOrCreate(id, 'data', {});
  const device = user.devices[label];
  const shelf = accountStates(storage);
  const errors = [];
  const read = async (userId, after, scope) => {
    const args = { userId, after, limit: ACCOUNT_PAGE };
    if (scope) args.scope = scope;
    const { record, events } = await link.client.api.account.read(args);
    return { record, events };
  };
  const accounts = createAccountCache({
    read,
    load: shelf.load,
    save: shelf.save,
    onDamage: (report) => errors.push(new Error(JSON.stringify(report))),
    ownUserId: user.userId,
  });
  const lists = createChatLists({
    storage,
    broadcast: () => {},
    client: () => link.client,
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
    files,
    report: (error) => errors.push(error),
    accounts,
    pairOf: (number) => user.pairOf(number),
    nodeName: async () => node,
  });
  harness.defer(t, () => lists.close());
  await lists.start();
  await lists.reconnected();
  const stored = async (chat) => {
    const copy = storage.entryCopy('chat-entry', chat, node);
    return (await copy.head()).seq;
  };
  const reconnect = async () => {
    link.client.close();
    await connect();
    await lists.reconnected();
  };
  return {
    tag,
    user,
    node,
    storage,
    lists,
    errors,
    stored,
    reconnect,
    get client() {
      return link.client;
    },
  };
};

const until = async (probe, ms, pause = 20) => {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await probe()) return true;
    if (Date.now() > deadline) return false;
    await delay(pause);
  }
};

const within = (promise, ms) =>
  Promise.race([promise, delay(ms).then(() => 'no answer')]);

const send = (device, chat, type, body) =>
  device.lists.api.send({ chat, type, body });

const summaryOf = async (device, chat) => {
  const { items } = await device.lists.api.summary({ chats: [chat] });
  return items[0];
};

const nodeHead = async (device, chat) => {
  const args = { chat, after: 0, limit: 1 };
  const { head } = await device.client.api.chats.read(args);
  return head.seq;
};

const stateOf = async (device, chat) => {
  const answer = await within(summaryOf(device, chat), ANSWER_MS);
  const isHung = answer === 'no answer';
  return JSON.stringify({
    tag: device.tag,
    chat,
    head: isHung ? answer : answer.head.seq,
    role: isHung ? answer : answer.role,
    stored: await device.stored(chat),
    codes: device.errors.map((error) => error.code ?? error.message),
  });
};

const joins = async (device, chat) => {
  const isIn = await until(async () => {
    const summary = await summaryOf(device, chat);
    return typeof summary?.role === 'string';
  }, JOIN_MS);
  if (!isIn) assert.fail(`not joined: ${await stateOf(device, chat)}`);
};

const nodeReaches = async (owner, chat, target) => {
  const found = { seq: 0 };
  const probe = async () => {
    found.seq = await nodeHead(owner, chat);
    return found.seq >= target;
  };
  const isThere = await until(probe, NODE_MS, NODE_POLL_MS);
  assert.ok(isThere, `${chat} reaches ${target} on the node`);
  return found.seq;
};

const arrives = async (device, chat, seq, round) => {
  const has = async () => {
    const stored = await device.stored(chat);
    return stored >= seq;
  };
  const arrived = await until(has, ARRIVE_MS);
  if (arrived) return;
  const state = await stateOf(device, chat);
  assert.fail(`round ${round}, ${seq} on the node: ${state}`);
};

const round = async (owner, devices, chat, index) => {
  const base = await nodeHead(owner, chat);
  const sent = devices.map((device) =>
    send(device, chat, 'message', {
      content: `${chat} round ${index} from ${device.tag}`,
      nick: device.tag,
      timestamp: Date.now(),
    }),
  );
  if (index % 3 === 0) sent.push(devices[1].lists.api.page({ chat }));
  if (index % 4 === 0) sent.push(devices.at(-1).lists.reconnected());
  await Promise.all(sent);
  const seq = await nodeReaches(owner, chat, base + devices.length);
  for (const device of devices) await arrives(device, chat, seq, index);
};

const rounds = async (owner, devices, chat, count) => {
  for (let index = 1; index <= count; index++) {
    await round(owner, devices, chat, index);
  }
};

const opens = async (device, chat, count) => {
  const page = await device.lists.api.page({ chat, limit: count });
  const messages = page.items.filter((item) => item.type === 'message');
  const sealed = messages.filter((item) => item.body === null || item.code);
  const seqs = sealed.map((item) => `${item.seq} ${item.code}`);
  assert.deepEqual(seqs, [], `${device.tag} opens the newest entries`);
};

const longer = async (kit, user, client, chat, count) => {
  const ops = [];
  for (let n = 0; n < count; n++) {
    const body = { content: `long ${n}`, nick: 'ann', timestamp: Date.now() };
    ops.push(
      await kit.write(user, 'a', { scope: chat, type: 'message', body }),
    );
  }
  await appendOn(client, chat, ops);
};

const twoNodes = async (t, cancelFirst = false) => {
  const { Metacom } = require('metacom');
  const { descriptorOf } = require('./fixtures/multi-device/session-client.js');
  const { createContactNodes } = await import(`${STATIC}contact-nodes.js`);
  const { createUpstreamAuth } = await import(`${STATIC}upstream-auth.js`);
  const { answerChallenge } = await import(`${STATIC}auth.js`);
  const records = await import(`${STATIC}conversation-record.js`);
  const kit = await createKit({});
  const connect = (url, options) => {
    assert.match(url, /^wss:\/\/127\.0\.0\.1:\d+$/);
    return Metacom.create(url.replace('wss:', 'ws:'), options);
  };
  const side = async (name, env) => {
    let running = await startCallServer(t, env);
    const address = `127.0.0.1:${running.xxiiPorts[0]}`;
    const origin = `https://${address}`;
    const user = await kit.user(name);
    await acceptAccount(user, `http://${address}`);
    const { userId } = user;
    const { deviceId, keys } = user.devices.a;
    const descriptor = await descriptorOf(user.devices.a);
    const owner = { userId, deviceId, descriptor };
    const identity = {
      api: { identity: async () => owner },
      snapshot: () => ({ state: 'ready' }),
      use: (task) => task({ deviceId, ...keys }),
      useAccount: (task) => task(user),
      respond: (args) =>
        answerChallenge({
          ...args,
          userId,
          descriptor,
          keys: { deviceId, ...keys },
        }),
    };
    const protection = { session: 'required', verify: async () => true };
    const online = async () => {
      const client = connect(`wss://${address}`, { protection });
      harness.defer(t, () => client.close());
      await client.open();
      const login = createUpstreamAuth({ identity, origin });
      assert.equal((await login.restore(client)).state, 'authenticated');
      await client.load('nodeinfo', 'protected', 'chats', 'account');
      return client;
    };
    const client = await online();
    const away = async () => {
      client.close();
      await harness.stopServer(running);
    };
    const back = async () => {
      running = await startCallServer(t, env, running.xxiiData);
      return online();
    };
    const nonce = crypto.randomUUID();
    const info = await client.api.nodeinfo.describe({
      endpoint: origin,
      nonce,
    });
    const { fingerprint, replica } = info;
    const home = { endpoint: origin, fingerprint, replica };
    const { seq, head } = user.state();
    const signer = { ...kit.signer(user, 'a'), home, seq, head };
    const visit = (other, request) => {
      const route = (conversation) => ({
        conversation,
        userId,
        deviceId,
        peer: other.user.userId,
        home: other.home,
        here: home.endpoint,
        request: request.digest,
      });
      const nodes = createContactNodes({ identity, route, connect });
      harness.defer(t, () => nodes.close());
      return nodes;
    };
    return { home, user, signer, visit, away, back, client, ...client.api };
  };
  const a = await side('first');
  const b = await side('second', {
    XXII_PORT: await harness.reservePort(),
    XXII_ICE_PORT: await harness.reservePort(),
  });
  let previous;
  const remove = async (side) => {
    const { text } = await records.createPolicy({
      ...side.signer,
      kind: 'remove',
      request: previous,
      prior: 0,
    });
    await side.protected.policy({ text });
  };
  const connectPair = async ({ from = a, side, cancel } = {}) => {
    const to = from === a ? b : a;
    if (side === to) await remove(to);
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const token = kit.lib.canonical.b64u(bytes);
    const hash = kit.lib.canonical.b64u(await kit.lib.suite.sha256(bytes));
    await to.protected.invite({ hash });
    if (side === from) await remove(from);
    const request = await records.createRequest({
      ...from.signer,
      peer: to.user.userId,
      peerHome: to.home,
      hash,
    });
    const { conversation } = request.body;
    const chat = `direct:${conversation}`;
    const local = await records.createAccept({
      ...from.signer,
      request,
      local: true,
    });
    const args = { text: request.text, local: local.text, hash };
    await from.protected.request(args);
    const guest = from.visit(to, request);
    await guest.introduce(conversation, { text: request.text, token });
    const { text } = await records.createAccept({ ...to.signer, request });
    await to.protected.accept({ text });
    const reverse = to.visit(from, request);
    if (cancel) {
      await from.protected.drop({ conversation, request: request.digest });
      await assert.rejects(reverse.introduce(conversation, { text }), {
        code: 'guest/unavailable',
      });
    } else {
      await reverse.introduce(conversation, { text });
      previous = request;
    }
    return { guest, reverse, chat, conversation };
  };
  const pair = await connectPair({ cancel: cancelFirst });
  return { kit, a, b, restore: connectPair, ...pair };
};

for (const opener of ['Alice', 'Bob']) {
  test(`${opener} can open a fresh link after a late acceptance`, async (t) => {
    const { a, b, restore, conversation } = await twoNodes(t, true);
    const from = opener === 'Alice' ? a : b;
    const pair = async (side) => {
      const { items } = await side.protected.conversations({});
      return items[0];
    };
    let previous;
    for (const first of [true, false]) {
      if (!first) await restore({ cancel: true });
      assert.deepEqual(await pair(a), previous);
      const late = await pair(b);
      assert.ok(late.accept);
      assert.notEqual(late.request, previous?.request);
      await restore({ from });
      previous = await pair(a);
      assert.equal(previous.conversation, conversation);
      assert.notEqual(previous.request, late.request);
      assert.ok(previous.accept);
      const other = await pair(b);
      assert.equal(other.request, previous.request);
      assert.equal(other.accept, previous.accept);
    }
  });
}

test('two nodes order the same signed changes independently', async (t) => {
  const { kit, a, b, guest, chat, conversation, restore } = await twoNodes(t);
  const visit = (method, args) =>
    guest.call(conversation, `chats/${method}`, { chat, ...args });
  const both = [a.user, b.user];
  const left = await kit.keysFor(a.user, 'a', chat, both);
  const right = await kit.keysFor(b.user, 'a', chat, both);
  const send = (type, body, fields = {}) =>
    kit.seal(a.user, 'a', left.key, { scope: chat, type, body, ...fields });
  const target = kit.randomId();
  const first = await send('message', kit.message('left'), { opId: target });
  const second = await kit.seal(b.user, 'a', right.key, {
    scope: chat,
    type: 'message',
    body: kit.message('right'),
  });
  const changed = [
    await send('react', { reactions: [] }, { target, seen: 8 }),
    await send('react', { reactions: ['ok'] }, { target, seen: 3 }),
    await send('pin', { at: 1 }, { target, seen: 1 }),
    await send('unpin', { at: 2 }, { target, seen: 2 }),
    await send('profile', { picture: null }, { seen: 3 }),
    await send('profile', { picture: null }, { seen: 1 }),
  ];
  const put = async (node, ops) => {
    const { results } = await node.chats.append({ chat, ops });
    for (const result of results) {
      assert.equal(result.status, 'stored', result.code);
    }
  };
  await put(a, [left.text, first, right.text, second, ...changed]);
  await put(b, [right.text, second]);
  const ops = [left.text, first, ...changed.toReversed()];
  assert.deepEqual(await visit('append', { ops }), {
    results: ops.map(() => ({ status: 'stored', code: '' })),
  });
  const digest = require('node:crypto').hash('sha256', first);
  assert.deepEqual(await visit('have', { ops: [[target, digest]] }), {
    ops: [target],
  });
  assert.equal(await visit('mark', { op: target }), true);
  assert.equal(
    (await b.chats.heads({})).items.find((item) => item.chat === chat).peer,
    4,
  );
  const state = async ({ chats }) => {
    const { entries, states, head } = await chats.read({ chat });
    assert.equal(entries.length, 10);
    assert.equal(
      (await gs.verifyEntries(entries, { hash: head.hash })).valid,
      true,
    );
    const [item] = states;
    const users = [a.user.userId];
    const { profiles } = await chats.authors({ chat, users });
    const at = (seq) => entries[seq - 1].content.op;
    const { key } = await chats.keys({ chat });
    return [
      at(item.react[users[0]]),
      at(item.pinAt),
      at(profiles[0].seq),
      key.commit,
    ];
  };
  for (const side of [b, a]) {
    const next = await restore({ side });
    assert.equal(next.chat, chat);
    const args = { chat, ops: [[target, digest]] };
    const found = await next.guest.call(conversation, 'chats/have', args);
    assert.deepEqual(found, { ops: [target] });
  }
  const smallest = [left.key.commit, right.key.commit].sort()[0];
  for (const node of [a, b]) {
    assert.deepEqual(await state(node), [
      changed[0],
      changed[3],
      changed[4],
      smallest,
    ]);
  }
  const opId = kit.randomId();
  const message = await send('message', kit.message('gone'), { opId });
  const remove = await send('delete', { at: 1 }, { target: opId });
  await put(a, [message, remove]);
  await put(b, [remove, message]);
  for (const { chats } of [a, b]) {
    const { entries, head } = await chats.read({ chat });
    assert.equal(
      (await gs.verifyEntries(entries, { hash: head.hash })).valid,
      true,
    );
    const { states } = await chats.state({ chat, targets: [opId] });
    const deletion = entries[states[0].deleted - 1];
    assert.equal(deletion.content.op, remove);
    assert.equal(states[0].deletedBy, a.user.userId);
    assert.equal(states[0].due, deletion.period + 65 * 60 * 1000);
  }
});

test('every entry of a group reaches every member', async (t) => {
  await startCallServer(t);
  const names = ['chat-lists.js', 'account-cache.js', 'account-states.js'];
  const loaded = names.map((name) => import(`${STATIC}${name}`));
  const parts = await Promise.all(loaded);
  const modules = Object.assign({}, ...parts);
  const kit = await createKit({});
  const users = {};
  const devices = {};
  for (const tag of ['ann', 'bob', 'eve']) {
    users[tag] = await kit.user(`delivery-${tag}`);
    await acceptAccount(users[tag]);
    devices[tag] = await deviceOf(t, tag, users[tag], 'a', modules);
  }
  const { ann, bob, eve } = devices;
  const roleOf = (tag, role) => ({ userId: users[tag].userId, role });
  const create = async (mode) => {
    const made = await foundOn(ann.client, kit, users.ann, { mode });
    await joins(ann, made.scope);
    return made.scope;
  };
  const addTo = (chat, tag) =>
    send(ann, chat, 'members', { add: [roleOf(tag, 'member')], remove: [] });

  const team = await create('ordinary');
  await addTo(team, 'bob');
  await joins(bob, team);
  await rounds(ann, [ann, bob], team, ROUNDS);
  await longer(kit, users.ann, ann.client, team, LONG);
  await addTo(team, 'eve');
  await joins(eve, team);
  await rounds(ann, [ann, bob, eve], team, ROUNDS);

  const vault = await create('closed');
  await addTo(vault, 'bob');
  await joins(bob, vault);
  await rounds(ann, [ann, bob], vault, ROUNDS);
  await addTo(vault, 'eve');
  await joins(eve, vault);
  await rounds(ann, [ann, bob, eve], vault, ROUNDS);
  await users.bob.add('c');
  const events = users.bob.texts().slice(-1);
  await bob.client.api.account.append({ userId: users.bob.userId, events });
  const phone = await deviceOf(t, 'bob-c', users.bob, 'c', modules);
  await joins(phone, vault);
  const all = [ann, bob, eve, phone];
  await rounds(ann, all, vault, ROUNDS);
  for (const device of all) await opens(device, vault, all.length);
});

const contentsOf = async (device, chat) => {
  const page = await device.lists.api.page({ chat, limit: 32 });
  const messages = page.items.filter((item) => item.type === 'message');
  return messages.map((item) => item.body?.content);
};

test('two devices recover their messages after a restore', async (t) => {
  const dir = harness.temporary(t, 'xxii-restore-');
  const dataPath = path.join(dir, 'data');
  const backup = path.join(dir, 'backup');
  const start = () => startCallServer(t, {}, dataPath);
  let server = await start();
  const names = ['chat-lists.js', 'account-cache.js', 'account-states.js'];
  const loaded = names.map((name) => import(`${STATIC}${name}`));
  const parts = await Promise.all(loaded);
  const modules = Object.assign({}, ...parts);
  const { createNodeHistory } = await import(`${STATIC}node-history.js`);
  const kit = await createKit({});
  const user = await kit.user('restore-ann');
  await acceptAccount(user);
  const ann = await deviceOf(t, 'ann', user, 'a', modules);
  const other = await kit.user('restore-bob');
  await acceptAccount(other);
  const bob = await deviceOf(t, 'bob', other, 'a', modules);
  const devices = [ann, bob];
  const made = await foundOn(ann.client, kit, user, { mode: 'ordinary' });
  const chat = made.scope;
  await joins(ann, chat);
  const add = [{ userId: other.userId, role: 'member' }];
  await send(ann, chat, 'members', { add, remove: [] });
  await joins(bob, chat);
  const say = async (speaker, content) => {
    const base = await nodeHead(ann, chat);
    const body = { content, nick: speaker.tag, timestamp: Date.now() };
    await send(speaker, chat, 'message', body);
    const seq = await nodeReaches(ann, chat, base + 1);
    for (const device of devices) await arrives(device, chat, seq, content);
    return seq;
  };
  await say(ann, 'before the copy');
  await harness.stopServer(server);
  await fs.cp(dataPath, backup, { recursive: true });
  server = await start();
  for (const device of devices) await device.reconnect();
  await say(ann, 'after the copy 1');
  const newest = await say(bob, 'after the copy 2');

  const read = () => ann.client.api.chats.read({ chat });
  const saved = (await read()).entries.slice(-2);

  await harness.stopServer(server);
  await fs.rm(dataPath, { recursive: true, force: true, maxRetries: 5 });
  await fs.cp(backup, dataPath, { recursive: true });
  await start();
  for (const device of devices) await device.reconnect();
  const restored = await nodeHead(ann, chat);
  assert.equal(restored, newest - 2);
  assert.equal(await ann.stored(chat), newest);
  const own = ['before the copy', 'after the copy 1', 'after the copy 2'];
  assert.deepEqual(await contentsOf(ann, chat), own);

  const over = [];
  for (let n = 0; n < 2; n++) {
    const body = { content: `over ${n}`, nick: 'ann', timestamp: n };
    const fields = { scope: chat, type: 'message', body };
    over.push(await kit.write(user, 'a', fields));
  }
  await appendOn(ann.client, chat, over);
  assert.equal(await nodeHead(ann, chat), newest);
  for (const device of devices) {
    const isRewritten = async () => {
      await device.lists.api.page({ chat });
      return (await summaryOf(device, chat)).problem === 'rewritten';
    };
    assert.ok(await until(isRewritten, NODE_MS), await stateOf(device, chat));
    assert.equal(await device.stored(chat), newest);
    assert.deepEqual(await contentsOf(device, chat), own);
  }

  for (const device of devices) {
    const history = createNodeHistory({
      storage: device.storage,
      connection: () => ({
        client: device.client,
        address: ORIGIN,
        name: device.node,
      }),
      recover: device.lists.recover,
      library: gs,
      broadcast: () => {},
    });
    harness.defer(t, () => history.close());
    const trusted = await history.api.trust({ node: ORIGIN });
    assert.ok(trusted.trustedAt > 0);
    assert.equal((await summaryOf(device, chat)).problem, '');
    await nodeReaches(device, chat, newest + (device === ann ? 1 : 2));
  }
  const { entries } = await read();
  for (const entry of saved) {
    const found = entries.filter((e) => e.operation === entry.operation);
    assert.equal(found.length, 1);
    assert.equal(found[0].content.op, entry.content.op);
  }
  for (const device of devices) await arrives(device, chat, newest + 2, 1);
  await say(bob, 'after trust');
  for (const device of devices) {
    const expected = [own[0], 'over 0', 'over 1', ...own.slice(1)];
    assert.deepEqual(await contentsOf(device, chat), [
      ...expected,
      'after trust',
    ]);
    assert.deepEqual(device.errors, []);
  }
});

test('only asked positions carry content on a long path', async (t) => {
  await startCallServer(t);
  const kit = await createKit({});
  const user = await kit.user('path-writer');
  await acceptAccount(user);
  const client = await connectAs(ORIGIN, user);
  harness.defer(t, () => client.close());
  await client.load('chats', 'periods');
  const { scope } = await foundOn(client, kit, user, { mode: 'open' });
  const target = kit.randomId();
  const pin = kit.randomId();
  const body = kit.message('m'.repeat(512));
  const batch = [];
  for (let seq = 2; seq <= 512; seq++) {
    const message = {
      type: 'message',
      opId: seq === 2 ? target : kit.randomId(),
      body,
    };
    const change = { type: 'pin', opId: pin, target, body: { at: 1 } };
    const fields = seq === 256 ? change : message;
    batch.push(await kit.write(user, 'a', { scope, ...fields }));
    if (batch.length === 64 || seq === 512) {
      await appendOn(client, scope, batch.splice(0));
    }
  }
  const { chats } = client.api;
  const chat = scope;
  const page = await chats.read({ chat, after: 1, limit: 50 });
  const bytes = Buffer.byteLength(JSON.stringify(page));
  t.diagnostic(`50 messages with a distant pin: ${bytes} bytes`);
  const whole = (entries) => entries.filter((entry) => 'content' in entry);
  const positions = (entries) => whole(entries).map((entry) => entry.seq);
  const all = page.entries.concat(page.extra);
  const expected = Array.from({ length: 50 }, (_, n) => n + 2);
  assert.deepEqual(
    positions(all).sort((a, b) => a - b),
    [...expected, 256],
  );
  assert.equal(new Set(all.map((entry) => entry.seq)).size, all.length);
  assert.ok(all.length > expected.length + 1);
  for (const entry of all) {
    if ('content' in entry) continue;
    assert.equal('erased' in entry, false);
    assert.equal('salt' in entry, false);
  }
  const known = await chats.read({ chat, known: 2, limit: 1 });
  assert.deepEqual(positions(known.entries), [512]);
  assert.ok(known.entries.some((entry) => entry.seq === 2));
  const found = await chats.find({ chat, ops: [target, pin] });
  assert.deepEqual(positions(found.entries), [2, 256]);
  const pins = await chats.pins({ chat });
  assert.deepEqual(positions(pins.entries), [2, 256]);
  const state = await chats.state({ chat, targets: [target] });
  assert.deepEqual(positions(state.extra), [256]);
  const roster = await chats.roster({ chat });
  assert.deepEqual(positions(roster.entries), [1]);
  const storage = await gs.open({ memory: true, schema: productSchema });
  harness.defer(t, () => storage.close());
  const { node } = await client.api.periods.state();
  const copy = storage.entryCopy('chat-entry', chat, node);
  const { seq, hash, period } = page.head;
  await copy.store({ entries: all, head: { seq, hash, period } });
  assert.equal((await copy.read({ limit: 1 })).entries.length, 0);
  const large = kit.message('界'.repeat(20000));
  for (let i = 0; i < 20; i++) {
    const fields = { scope, type: 'message', body: large };
    batch.push(await kit.write(user, 'a', fields));
    if (batch.length === 5) await appendOn(client, chat, batch.splice(0));
  }
  for (const args of [{ after: 512 }, { before: 533 }]) {
    const part = await chats.read({ chat, known: 1, ...args });
    const seqs = positions(part.entries);
    assert.ok(Buffer.byteLength(JSON.stringify(part)) <= 1024 * 1024);
    assert.ok(seqs.length > 0 && seqs.length < 20);
    if (args.after) assert.equal(seqs[0], 513);
    else assert.equal(seqs.at(-1), 532);
  }
});

test(
  'two workers write together and catch up after a node stops',
  {
    timeout: 90000,
  },
  async (t) => {
    const { a, b, kit, guest, reverse, chat } = await twoNodes(t);
    const { createChatLists } = await import(`${STATIC}chat-lists.js`);
    const { createAccountCache } = await import(`${STATIC}account-cache.js`);
    const { accountStates } = await import(`${STATIC}account-states.js`);
    const errors = [];
    const copies = new Map();
    const worker = async (side, other, nodes) => {
      const { client, user, signer } = side;
      const { userId, deviceId } = signer;
      const storage = await gs.open({ memory: true, schema: productSchema });
      harness.defer(t, () => storage.close());
      for (const id of DATA_KEYS) {
        await storage.keys.loadOrCreate(id, 'data', {});
      }
      const read = (userId, after, scope) =>
        client.api.account.read({ userId, after, scope, limit: ACCOUNT_PAGE });
      const accounts = createAccountCache({
        ...accountStates(storage),
        ownUserId: userId,
        read,
        onDamage: (damage) => errors.push(damage),
      });
      const lists = createChatLists({
        storage,
        files,
        accounts,
        nodes,
        nodeName: async () => side.home.replica,
        remote: (scope) => (scope === chat ? other.home.replica : ''),
        client: () => client,
        account: async () => ({ userId, deviceId }),
        signer: async () => ({ ...signer, state: user.state() }),
        pairOf: (number) => user.pairOf(number),
        broadcast: () => {},
        report: (error) => errors.push(error),
      });
      harness.defer(t, () => lists.close());
      await lists.restart();
      const { replica } = side.home;
      copies.set(lists, storage.entryCopy('chat-entry', chat, replica));
      return lists;
    };
    const alice = await worker(a, b, guest);
    const bob = await worker(b, a, reverse);
    const write = (lists, content) =>
      lists.api.send({ chat, type: 'message', body: kit.message(content) });
    const entries = async (chats) =>
      (await chats.read({ chat, limit: 50 })).entries.map((e) => e.content.op);
    const messages = (texts) =>
      texts.map((text) => JSON.parse(text)).filter((e) => e.type === 'message');
    const reaches = async (chats, count) => {
      const done = async () => messages(await entries(chats)).length >= count;
      assert.ok(
        await until(done, NODE_MS, NODE_POLL_MS),
        `waiting for ${count} messages: ${errors.map((e) => e.message)}`,
      );
    };
    await Promise.all([write(alice, 'first'), write(bob, 'second')]);
    await reaches(a.chats, 2);
    await reaches(b.chats, 2);
    const first = await entries(a.chats);
    assert.deepEqual(first.toSorted(), (await entries(b.chats)).toSorted());
    const { seq } = (await a.chats.read({ chat, limit: 1 })).head;
    const copied = async () => {
      const range = { after: 0, limit: seq };
      return (await copies.get(alice).read(range)).entries.length === seq;
    };
    assert.ok(await until(copied, NODE_MS, NODE_POLL_MS), 'the copy of alice');
    const { key } = await a.chats.keys({ chat });
    await bob.close();
    reverse.close();
    await b.away();
    for (let i = 0; i < 10; i++) {
      await write(alice, `offline ${i}`);
      if (i === 4) {
        await reaches(a.chats, 7);
        await alice.restart();
      }
    }
    await reaches(a.chats, 12);
    const own = await entries(a.chats);
    const late = messages(own).slice(2);
    assert.ok(late.every((item) => item.key === key.commit));
    const other = await b.back();
    await alice.reconnected();
    await reaches(other.api.chats, 12);
    assert.deepEqual((await entries(other.api.chats)).sort(), own.sort());
    const page = await alice.api.page({ chat, limit: 50 });
    assert.equal(page.items.filter((item) => item.body?.content).length, 12);
    assert.deepEqual(errors, []);
  },
);

test('a guest pass keeps a conflict and marks by operation', async (t) => {
  const { kit, a, b, guest, chat } = await twoNodes(t);
  const { createChatDelivery } = await import(`${STATIC}chat-delivery.js`);
  const { userId } = a.user;
  const members = [a.user, b.user];
  const { text, key } = await kit.keysFor(a.user, 'a', chat, members);
  const make = (content, opId) =>
    kit.seal(a.user, 'a', key, {
      scope: chat,
      type: 'message',
      body: kit.message(content),
      opId,
    });
  const conflict = kit.randomId();
  const last = kit.randomId();
  const own = await make('mine', conflict);
  const other = await make('earlier', conflict);
  const shown = await make('shown', last);
  const before = await make('extra', kit.randomId());
  const left = [text, own, shown];
  const right = [text, other, before];
  await a.chats.append({ chat, ops: left });
  await b.chats.append({ chat, ops: right });
  const storage = await gs.open({ memory: true, schema: productSchema });
  harness.defer(t, () => storage.close());
  for (const id of DATA_KEYS) await storage.keys.loadOrCreate(id, 'data', {});
  const copy = storage.entryCopy('chat-entry', chat, a.home.replica);
  const { entries, head } = await a.chats.read({ chat });
  assert.deepEqual(
    entries.map((e) => e.content.op),
    left,
  );
  const { seq, hash, period } = head;
  await copy.store({ entries, head: { seq, hash, period } });
  const errors = [];
  const delivery = createChatDelivery({
    storage,
    userId,
    nodes: guest,
    copyOf: () => copy,
    replica: () => a.home.replica,
    remote: () => b.home.replica,
    heldOf: async () => '',
    verify: async (chat, entry) => {
      const parsed = kit.entry.readStored(entry).entry;
      await kit.entry.verifyListEntry(parsed, a.user.state());
      return parsed;
    },
    keyOf: async () => entries[0],
    changed: () => {},
    report: (error) => errors.push(error),
  });
  harness.defer(t, delivery.close);
  await delivery.mark(chat, 3, last);
  const marked = async () => {
    const { items } = await b.chats.heads({});
    return items.find((item) => item.chat === chat)?.peer === 4;
  };
  assert.ok(await until(marked, NODE_MS, NODE_POLL_MS));
  assert.equal(await delivery.failure(chat, conflict), 'chats/conflict');
  const page = await b.chats.read({ chat });
  assert.deepEqual(
    page.entries.map((e) => e.content.op),
    [...right, shown],
  );
  assert.deepEqual(errors, []);
});
