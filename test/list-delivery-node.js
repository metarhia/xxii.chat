'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomBytes } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const gs = require('globalstorage');

const { productSchema } = require('../application/static/storage-schema.js');
const build = require('./fixtures/multi-device/account-build.js');
const harness = require('./harness.js');
const { ORIGIN, startCallServer, connectAs, acceptAccount } = harness;

const STATIC = '../application/static/';
const DATA_KEYS = ['xxii-protected-state', 'xxii-protected-bodies'];
const ACCOUNT_PAGE = 256;
const JOIN_MS = 20000;
const SHOWN_MS = 10000;
const RECORD = { seq: 3, hash: 'ab'.repeat(32) };

const files = {
  claim: async () => {},
  copy: async () => {},
  seal: async () => ({ files: [], blobs: [] }),
  stage: async () => ({ blobs: [] }),
  release: async () => {},
  forget: async () => {},
  want: async () => {},
};

const until = async (probe, ms, pause = 20) => {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await probe()) return true;
    if (Date.now() > deadline) return false;
    await delay(pause);
  }
};

const deviceOf = async (t, tag, user, modules, record = null) => {
  const { createChatLists, createAccountCache, accountStates } = modules;
  const client = await connectAs(ORIGIN, user, 'a');
  harness.defer(t, () => client.close());
  await client.load('account', 'periods');
  const { node } = await client.api.periods.state();
  const storage = await gs.open({ memory: true, schema: productSchema });
  harness.defer(t, () => storage.close());
  for (const id of DATA_KEYS) await storage.keys.loadOrCreate(id, 'data', {});
  const device = user.devices.a;
  const shelf = accountStates(storage);
  const damages = [];
  const read = async (userId, after, scope) => {
    const args = { userId, after, limit: ACCOUNT_PAGE };
    if (scope) args.scope = scope;
    const { record, events } = await client.api.account.read(args);
    return { record, events };
  };
  const accounts = createAccountCache({
    read,
    load: shelf.load,
    save: shelf.save,
    onDamage: (report) => damages.push(report),
    ownUserId: user.userId,
  });
  const errors = [];
  const lists = createChatLists({
    storage,
    nodeName: async () => node,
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
    files,
    report: (error) => errors.push(error),
    accounts,
    pairOf: (number) => user.pairOf(number),
    recordOf: async () => record,
  });
  harness.defer(t, () => lists.close());
  await lists.start();
  await lists.reconnected();
  return { tag, user, client, lists, errors, damages };
};

const send = (device, chat, type, body) =>
  device.lists.api.send({ chat, type, body });

const summaryOf = async (device, chat) => {
  const { items } = await device.lists.api.summary({ chats: [chat] });
  return items[0];
};

const codesOf = (device) =>
  device.errors.map((error) => error.code ?? error.message);

const joins = async (device, chat) => {
  const isIn = await until(async () => {
    const summary = await summaryOf(device, chat);
    return typeof summary?.role === 'string';
  }, JOIN_MS);
  assert.ok(isIn, `${device.tag} joins: ${JSON.stringify(codesOf(device))}`);
};

const shows = async (device, chat, content) => {
  let page = null;
  const isShown = await until(async () => {
    page = await device.lists.api.page({ chat });
    return page.items.some((item) => item.body?.content === content);
  }, SHOWN_MS);
  const items = page?.items.map((i) => `${i.seq}:${i.type}:${i.code}`);
  const state = JSON.stringify({ items, codes: codesOf(device) });
  assert.ok(isShown, `${device.tag} shows ${content}: ${state}`);
};

const message = (tag, content) => ({
  content,
  nick: tag,
  timestamp: Date.now(),
});

test('a closed group message goes over the node with new keys', async (t) => {
  await startCallServer(t);
  const names = ['chat-lists.js', 'account-cache.js', 'account-states.js'];
  const loaded = names.map((name) => import(`${STATIC}${name}`));
  const parts = await Promise.all(loaded);
  const modules = Object.assign({}, ...parts);
  const entry = await import(`${STATIC}chat-entry.js`);
  const lib = await build.load();
  const users = {};
  const devices = {};
  for (const tag of ['ann', 'bob']) {
    users[tag] = await build.createUser(lib, `list-${tag}`);
    await acceptAccount(users[tag]);
    const record = tag === 'ann' ? RECORD : null;
    devices[tag] = await deviceOf(t, tag, users[tag], modules, record);
  }
  const { ann, bob } = devices;
  const roleOf = (tag, role) => ({ userId: users[tag].userId, role });
  const salt = randomBytes(16).toString('base64url');
  const founder = users.ann.userId;
  const founding = { mode: 'closed', writers: 'all', founder, salt };
  const vault = `chat:closed:${await entry.chatIdOf(founding)}`;
  const owner = { add: [roleOf('ann', 'owner')], remove: [], founding };
  const member = { add: [roleOf('bob', 'member')], remove: [] };
  await send(ann, vault, 'members', owner);
  await send(ann, vault, 'about', { name: 'Vault' });
  await send(ann, vault, 'members', member);
  await joins(bob, vault);
  await send(ann, vault, 'message', message('ann', 'sealed hello'));
  await shows(bob, vault, 'sealed hello');
  await send(bob, vault, 'message', message('bob', 'sealed answer'));
  await shows(ann, vault, 'sealed answer');

  const page = await ann.client.api.chats.read({ chat: vault, after: 0 });
  const parsed = page.entries.map((item) => entry.readStored(item).entry);
  const types = parsed.map((item) => item.header.type);
  const expected = ['members', 'keys', 'about', 'members', 'keys'];
  assert.deepEqual(types.slice(0, expected.length), expected);
  assert.ok(parsed.every((item) => item.header.v === entry.LIST_VERSION));
  const ofType = (type) => parsed.filter((item) => item.header.type === type);
  const keysEntries = ofType('keys');
  assert.equal(keysEntries.length, 2);
  const first = keysEntries[0].body;
  const keys = keysEntries[1].body;
  const sealedTo = (body) => body.envelopes.map((item) => item[0]);
  assert.deepEqual(sealedTo(first), [users.ann.userId]);
  const ids = [users.ann.userId, users.bob.userId].sort();
  assert.deepEqual(sealedTo(keys), ids);
  const keyNames = (type) => ofType(type).map((item) => item.header.key);
  assert.deepEqual(keyNames('about'), [first.commit, keys.commit]);
  assert.deepEqual(keyNames('message'), [keys.commit, keys.commit]);
  const messages = ofType('message');
  assert.equal(messages[0].body, null);
  assert.deepEqual(messages[0].header.record, RECORD);
  assert.equal(messages[1].header.record, null);
  const isNamed = async () => {
    const summary = await summaryOf(bob, vault);
    return summary?.about?.name === 'Vault';
  };
  assert.ok(await until(isNamed, SHOWN_MS), 'bob reads the name');
  assert.deepEqual(ann.damages.concat(bob.damages), []);
  assert.deepEqual(codesOf(ann).concat(codesOf(bob)), []);
});
