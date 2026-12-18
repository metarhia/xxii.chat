'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/account-build.js');

const STATIC = '../application/static/';
const PAGE = 256;

const codeOf = async (task) => {
  try {
    await task();
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

const coded = (code) => Object.assign(new Error(code), { code });

const pageOf = (user, after) => {
  const texts = user.texts();
  const periods = user.periods();
  const events = texts.slice(after, after + PAGE).map((text, i) => ({
    seq: after + i + 1,
    period: periods[after + i],
    text,
  }));
  return { record: { seq: texts.length, head: user.state().head }, events };
};

const storeOf = (user) => ({
  userId: user.userId,
  state: () => user.state(),
  texts: () => user.texts(),
});

const keysOf = (user) => {
  const device = user.devices.a;
  return {
    deviceId: device.deviceId,
    signPrivate: device.keys.signPrivate,
    encPrivate: device.keys.encKeys.privateKey,
    encPublic: device.keys.encKeys.publicKey,
  };
};

const setup = async (t) => {
  const { open } = require('globalstorage');
  const { productSchema } = await import(`${STATIC}storage-schema.js`);
  const { createListAccounts } = await import(`${STATIC}list-accounts.js`);
  const lib = await build.load();
  const users = {};
  for (const tag of ['alice', 'bob']) {
    users[tag] = await build.createUser(lib, tag);
  }
  const storage = await open({ memory: true, schema: productSchema });
  t.after(() => storage.close());
  const reads = [];
  const signed = { user: users.alice };
  const api = {
    read: async (args) => {
      reads.push(args);
      const found = Object.values(users).find((u) => u.userId === args.userId);
      if (found === undefined) throw coded('account/missing');
      return pageOf(found, args.after);
    },
  };
  const server = {
    active: true,
    load: async () => {},
    api: { account: api },
  };
  const damages = [];
  const listed = createListAccounts({
    storage,
    account: async () => ({
      userId: signed.user.userId,
      deviceId: signed.user.devices.a.deviceId,
    }),
    useAccount: async (task) => task(storeOf(signed.user)),
    useKeys: async (task) => task(keysOf(signed.user)),
    client: () => server,
    broadcast: (name, data) => damages.push([name, data]),
  });
  return { lib, users, listed, reads, signed, damages };
};

test('own pairs are opened from the own seeds once', async (t) => {
  const { lib, users, listed } = await setup(t);
  const pair = await listed.pairOf(0);
  const expected = await users.alice.pairOf(0);
  assert.deepEqual(pair.publicKey, expected.publicKey);
  assert.equal(await listed.pairOf(0), pair);
  const code = await codeOf(() => listed.pairOf(5));
  assert.equal(code, 'account-key/number');
  const seed = await listed.seedOf(0);
  assert.equal(seed.length, 32);
  const fromSeed = await lib.keys.pairOfSeed(seed);
  assert.deepEqual(fromSeed.publicKey, expected.publicKey);
  seed.fill(0);
  assert.notDeepEqual(await listed.seedOf(0), seed);
  assert.equal(await codeOf(() => listed.seedOf(5)), 'account-key/number');
});

test('a peer state is kept and read again only when it is newer', async (t) => {
  const { users, listed, reads } = await setup(t);
  const own = users.alice.state();
  const mine = await listed.state({
    userId: own.userId,
    head: own.head,
    seq: own.seq,
  });
  assert.equal(mine.head, own.head);
  assert.equal(reads.length, 0);
  const bob = users.bob.state();
  const args = { userId: bob.userId, head: bob.head, seq: bob.seq };
  const first = await listed.state({ ...args, scope: 'group:chat:x' });
  assert.equal(first.head, bob.head);
  assert.equal(reads.length, 1);
  assert.equal(reads[0].scope, 'group:chat:x');
  await listed.state(args);
  assert.equal(reads.length, 1);
  await users.bob.add('b', 'full', 2);
  const moved = users.bob.state();
  const next = await listed.state({
    userId: bob.userId,
    head: moved.head,
    seq: moved.seq,
  });
  assert.equal(next.seq, moved.seq);
  assert.equal(reads.length, 2);
  await listed.state(args);
  assert.equal(reads.length, 2);
  const wrong = await codeOf(() => listed.state({ ...args, seq: -1 }));
  assert.equal(wrong, 'account/invalid');
});

test('hints given before the first check are kept', async (t) => {
  const { users, listed, reads } = await setup(t);
  const bob = users.bob.userId;
  await listed.accounts.check([bob]);
  assert.equal(reads.length, 1);
  await users.bob.add('b', 'full', 2);
  listed.accounts.hint(bob, users.bob.state().head);
  const states = await listed.accounts.check([bob]);
  assert.equal(states.get(bob).seq, users.bob.state().seq);
  assert.equal(reads.length, 2);
  assert.equal(listed.accounts.stateOf(bob).seq, users.bob.state().seq);
});

test('another signed-in account gets its own cache', async (t) => {
  const { users, listed, signed } = await setup(t);
  await listed.accounts.check([users.bob.userId]);
  signed.user = users.bob;
  const own = await codeOf(() => listed.accounts.check([users.bob.userId]));
  assert.equal(own, 'account/own');
  const states = await listed.accounts.check([users.alice.userId]);
  assert.equal(states.get(users.alice.userId).userId, users.alice.userId);
});

test('a peer device is answered from the account state', async (t) => {
  const { users, listed } = await setup(t);
  const alice = users.alice;
  const own = await listed.peerDevice(alice.userId, alice.devices.a.deviceId);
  assert.deepEqual(own, { userId: alice.userId, kind: 'full' });
  const bob = users.bob;
  await bob.add('b', 'full', 2);
  await bob.add('s', 'storage', 2);
  const full = await listed.peerDevice(bob.userId, bob.devices.b.deviceId);
  assert.deepEqual(full, { userId: bob.userId, kind: 'full' });
  const kept = await listed.peerDevice(bob.userId, bob.devices.s.deviceId);
  assert.deepEqual(kept, { userId: bob.userId, kind: 'storage' });
  assert.equal(await listed.peerDevice(bob.userId, 'f'.repeat(64)), null);
  await bob.remove('b', 3);
  listed.accounts.hint(bob.userId, bob.state().head);
  assert.equal(
    await listed.peerDevice(bob.userId, bob.devices.b.deviceId),
    null,
  );
});
