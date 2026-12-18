'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/account-build.js');

const STATIC = '../application/static/';
const DATA_KEYS = ['xxii-protected-state', 'xxii-protected-bodies'];
const GROUP = 'chat:closed:keyChainGroupAbcdefghA';

const codeOf = async (task) => {
  try {
    await task();
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

const setup = async (t) => {
  const { open } = require('globalstorage');
  const { productSchema } = await import(`${STATIC}storage-schema.js`);
  const { createKeyChain } = await import(`${STATIC}list-key-chain.js`);
  const keys = await import(`${STATIC}list-keys.js`);
  const lib = await build.load();
  const users = {};
  for (const tag of ['alice', 'bob', 'carol']) {
    users[tag] = await build.createUser(lib, tag);
  }
  const roster = {
    ids: [users.alice.userId, users.bob.userId],
    seq: 1,
    newest: 1,
    members: async () => roster.ids.slice(),
    position: async () => ({
      roster: roster.seq,
      newest: roster.newest,
      problem: '',
    }),
  };
  const damaged = new Set();
  const accounts = {
    hinted: [],
    check: async (userIds) => {
      const found = Object.values(users).filter((user) =>
        userIds.includes(user.userId),
      );
      const isDamaged = userIds.some((userId) => damaged.has(userId));
      const fork = Object.assign(new Error(''), { code: 'account/fork' });
      if (isDamaged) throw fork;
      return new Map(found.map((user) => [user.userId, user.state()]));
    },
    hint: (userId, head) => accounts.hinted.push([userId, head]),
  };
  const chains = [];
  const chainOf = async (tag, extra = {}) => {
    const user = users[tag];
    const storage = await open({ memory: true, schema: productSchema });
    for (const id of DATA_KEYS) await storage.keys.loadOrCreate(id, 'data', {});
    t.after(() => storage.close());
    const renewed = [];
    const newest = [];
    const chain = createKeyChain({
      storage,
      userId: user.userId,
      accounts,
      ownState: async () => user.state(),
      pairOf: (number) => user.pairOf(number),
      roster,
      hintsOf: async () => null,
      newestOf: async (chat) => newest.push(chat),
      renew: (chat) => renewed.push(chat),
      dropScope: async () => {},
      report: () => {},
      ...extra,
    });
    chains.push(chain);
    return { chain, renewed, newest, user };
  };
  return { users, roster, accounts, damaged, chainOf, keys };
};

const keysEntry = (user, body) => ({ header: { userId: user.userId }, body });

test('a key is made for the members and used while it is fresh', async (t) => {
  const { users, chainOf } = await setup(t);
  const alice = await chainOf('alice');
  const first = await alice.chain.sealing(GROUP);
  const ids = first.keys.envelopes.map((item) => item[0]);
  assert.deepEqual(ids, [users.alice.userId, users.bob.userId].sort());
  const again = await alice.chain.sealing(GROUP);
  assert.equal(again.commit, first.commit);
  assert.equal(again.keys, null);
  assert.deepEqual(again.material, first.material);
  await alice.chain.learnKeys(GROUP, keysEntry(users.alice, first.keys), 2);
  const stored = await alice.chain.sealing(GROUP);
  assert.equal(stored.commit, first.commit);
  assert.equal(stored.keys, null);
  const bob = await chainOf('bob');
  const isNew = await bob.chain.learnKeys(
    GROUP,
    keysEntry(users.alice, first.keys),
    2,
  );
  assert.equal(isNew, true);
  const opened = await bob.chain.material(GROUP, first.commit);
  assert.deepEqual(opened, first.material);
});

test('a members change or a new number makes a new key', async (t) => {
  const { users, roster, chainOf } = await setup(t);
  const alice = await chainOf('alice');
  const first = await alice.chain.sealing(GROUP);
  await alice.chain.learnKeys(GROUP, keysEntry(users.alice, first.keys), 2);
  const change = { add: [{ userId: users.carol.userId, role: 'member' }] };
  const added = await alice.chain.sealing(GROUP, change);
  assert.notEqual(added.commit, first.commit);
  assert.equal(added.keys.envelopes.length, 3);
  await alice.chain.learnMembers(GROUP, 3, users.alice.userId);
  roster.ids = roster.ids.concat(users.carol.userId);
  roster.seq = 3;
  roster.newest = 3;
  await alice.chain.learnKeys(GROUP, keysEntry(users.alice, added.keys), 4);
  const kept = await alice.chain.sealing(GROUP);
  assert.equal(kept.commit, added.commit);
  assert.equal(kept.keys, null);
  await users.bob.add('b', 'full', 2);
  await users.bob.remove('b', 3);
  const raised = await alice.chain.sealing(GROUP);
  assert.notEqual(raised.commit, added.commit);
  const bobs = raised.keys.envelopes.find(
    (item) => item[0] === users.bob.userId,
  );
  assert.equal(bobs[1], users.bob.state().number);
});

test('an envelope that opens to another key is declared broken', async (t) => {
  const { users, chainOf, keys } = await setup(t);
  const alice = await chainOf('alice');
  const bob = await chainOf('bob');
  const made = await alice.chain.sealing(GROUP);
  const other = await keys.makeChatKey(GROUP, [
    {
      userId: users.bob.userId,
      number: users.bob.state().number,
      public: users.bob.state().public,
    },
  ]);
  const swapped = made.keys.envelopes.map((item) =>
    item[0] === users.bob.userId ? other.body.envelopes[0] : item,
  );
  const body = { ...made.keys, envelopes: swapped };
  const isNew = await bob.chain.learnKeys(
    GROUP,
    keysEntry(users.alice, body),
    2,
  );
  assert.equal(isNew, false);
  assert.deepEqual(bob.renewed, [GROUP]);
  const next = await bob.chain.sealing(GROUP);
  assert.equal(next.keys.broken, made.commit);
  await alice.chain.learnKeys(GROUP, keysEntry(users.alice, made.keys), 2);
  assert.deepEqual(alice.renewed, []);
});

test('an entry names the last key before it', async (t) => {
  const { users, roster, chainOf } = await setup(t);
  const alice = await chainOf('alice');
  const first = await alice.chain.sealing(GROUP);
  await alice.chain.learnKeys(GROUP, keysEntry(users.alice, first.keys), 2);
  const named = await alice.chain.named(GROUP, first.commit, 4);
  assert.deepEqual(named.material, first.material);
  await alice.chain.learnMembers(GROUP, 5, users.alice.userId);
  roster.seq = 5;
  roster.newest = 5;
  const late = await codeOf(() => alice.chain.named(GROUP, first.commit, 6));
  assert.equal(late, 'entry/key');
  const early = await codeOf(() => alice.chain.named(GROUP, first.commit, 2));
  assert.equal(early, 'entry/key');
  const next = await alice.chain.sealing(GROUP);
  await alice.chain.learnKeys(GROUP, keysEntry(users.alice, next.keys), 6);
  const fresh = await alice.chain.named(GROUP, next.commit, 7);
  assert.deepEqual(fresh.material, next.material);
  const unknown = await alice.chain.named(GROUP, 'A'.repeat(43), 7);
  assert.equal(unknown.isKnown, false);
  assert.deepEqual(await alice.chain.seqsOf(GROUP, [first.commit]), [2]);
  assert.deepEqual(await alice.chain.seqsOf(GROUP, []), [6]);
});

test('a key for other accounts than the members is refused', async (t) => {
  const { users, roster, chainOf } = await setup(t);
  const alice = await chainOf('alice');
  const bob = await chainOf('bob');
  roster.ids = [users.alice.userId, users.bob.userId, users.carol.userId];
  const made = await alice.chain.sealing(GROUP);
  roster.ids = [users.alice.userId, users.bob.userId];
  const entry = keysEntry(users.alice, made.keys);
  const isNew = await bob.chain.learnKeys(GROUP, entry, 2);
  assert.equal(isNew, false);
  assert.equal(await bob.chain.material(GROUP, made.commit), null);
  const code = await codeOf(() => bob.chain.named(GROUP, made.commit, 3));
  assert.equal(code, 'entry/key');
  const waiting = await codeOf(() => bob.chain.given(GROUP, entry));
  assert.equal(waiting, 'keys/members');
});

test('no key is sealed while an account list is in doubt', async (t) => {
  const { users, damaged, chainOf } = await setup(t);
  const alice = await chainOf('alice');
  damaged.add(users.bob.userId);
  const code = await codeOf(() => alice.chain.sealing(GROUP));
  assert.equal(code, 'account/fork');
});

test('a refused key makes the next seal learn the newest first', async (t) => {
  const { chainOf } = await setup(t);
  const alice = await chainOf('alice');
  const made = await alice.chain.sealing(GROUP);
  alice.chain.refused(GROUP, made.commit);
  const next = await alice.chain.sealing(GROUP);
  assert.deepEqual(alice.newest, [GROUP]);
  assert.notEqual(next.commit, made.commit);
  assert.notEqual(next.keys, null);
});

test('hints are asked first, after a refusal, a move and a day', async (t) => {
  const { users, chainOf } = await setup(t);
  const asked = [];
  const clock = { time: 1000 };
  const hintsOf = async (chat) => {
    asked.push(chat);
    return { key: null, members: [] };
  };
  const alice = await chainOf('alice', { hintsOf, now: () => clock.time });
  const made = await alice.chain.sealing(GROUP);
  await alice.chain.sealing(GROUP);
  assert.equal(asked.length, 1);
  alice.chain.refused(GROUP, made.commit);
  await alice.chain.sealing(GROUP);
  await alice.chain.sealing(GROUP);
  assert.equal(asked.length, 2);
  await alice.chain.moved(users.carol.userId);
  await alice.chain.sealing(GROUP);
  assert.equal(asked.length, 2);
  await alice.chain.moved(users.bob.userId);
  await alice.chain.sealing(GROUP);
  assert.equal(asked.length, 3);
  clock.time += 86400000;
  await alice.chain.sealing(GROUP);
  assert.equal(asked.length, 4);
});

test('direct keys coexist, seal with the smaller one', async (t) => {
  const { users, chainOf } = await setup(t);
  const pair = [users.alice.userId, users.bob.userId].sort().join('_');
  const chat = `direct:${pair}`;
  const alice = await chainOf('alice');
  const bob = await chainOf('bob');
  const first = await alice.chain.sealing(chat);
  const second = await bob.chain.sealing(chat);
  const entries = [
    [first, users.alice],
    [second, users.bob],
  ].sort(([a], [b]) => (a.commit < b.commit ? -1 : 1));
  for (const { chain } of [alice, bob]) {
    for (const [index, [key, user]] of entries.entries()) {
      await chain.learnKeys(chat, keysEntry(user, key.keys), index + 1);
    }
    for (const [key] of entries) {
      const named = await chain.named(chat, key.commit, 3);
      assert.deepEqual(named.material, key.material);
    }
    assert.equal((await chain.sealing(chat)).commit, entries[0][0].commit);
  }
});

test('a broken direct key stays out of use in either order', async (t) => {
  const { open } = require('globalstorage');
  const { productSchema } = await import(`${STATIC}storage-schema.js`);
  const { createDirectKeys } = await import(`${STATIC}direct-key-index.js`);
  const storage = await open({ memory: true, schema: productSchema });
  t.after(() => storage.close());
  const keys = createDirectKeys(storage);
  const members = ['alice', 'bob'];
  const accounts = [
    ['alice', 1],
    ['bob', 1],
  ];
  const numbers = new Map(accounts);
  const first = { seq: 1, commit: 'A', author: 'alice', accounts };
  const other = { seq: 2, commit: 'B', author: 'bob', accounts };
  const fresh = { ...other, seq: 3, commit: 'C', broken: 'A' };
  const next = {
    ...first,
    seq: 4,
    commit: 'D',
    accounts: [
      ['alice', 1],
      ['bob', 2],
    ],
  };
  for (const reversed of [true, false]) {
    const scope = String(reversed);
    const entries = [first, other, fresh, next];
    if (reversed) entries.reverse();
    for (const entry of entries) await keys.place(scope, entry);
    const best = (map) => keys.choose(scope, members, map);
    assert.equal((await best(numbers)).commit, 'B');
    const rotated = new Map(next.accounts);
    assert.equal((await best(rotated)).seq, 4);
    rotated.set('bob', 3);
    assert.equal(await best(rotated), null);
  }
});
