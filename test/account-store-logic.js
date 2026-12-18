'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const build = require('./fixtures/multi-device/account-build.js');

const STATIC = '../application/static/';

const codeOf = async (task) => {
  try {
    await task();
    return '';
  } catch (error) {
    return error.code ?? error.message;
  }
};

const nodeOf = async (lib, texts, periods) => {
  const events = texts.map((text, i) => ({
    seq: i + 1,
    period: periods[i],
    text,
  }));
  const head = await lib.list.eventIdOf(texts.at(-1));
  const record = { seq: texts.length, head };
  return async (after) => ({ record, events: events.slice(after) });
};

const memoryBackend = () => {
  const rows = [];
  return {
    rows,
    load: async () => rows.map((row) => ({ ...row })),
    put: async (seq, event) => {
      rows[seq - 1] = { ...event };
    },
  };
};

const seedsOf = async (user, label) => {
  const { createSeeds } = await import(`${STATIC}account-seeds.js`);
  const device = user.devices[label];
  const keys = device.keys.encKeys;
  const texts = user.texts();
  return createSeeds({ texts, deviceId: device.deviceId, keys });
};

test('every full device opens every seed of its account', async () => {
  const lib = await build.load();
  const user = await build.createUser(lib, 'ann');
  await user.add('b');
  await user.add('c');
  await user.remove('c');
  await user.rotate();
  await user.handOver('b');
  await user.remove('a');
  const n = await user.recover('n', ['b']);
  assert.equal(user.state().number, 4);
  for (const label of ['b', 'n']) {
    const seeds = await seedsOf(user, label);
    assert.equal(seeds.userId, user.userId);
    assert.equal(seeds.number, 4);
    for (let number = 4; number >= 0; number--) {
      assert.deepEqual(await seeds.seed(number), user.seedOf(number));
    }
  }
  const later = await seedsOf(user, 'n');
  assert.deepEqual(await later.seed(0), user.seedOf(0));
  assert.deepEqual(await later.current(), user.seedOf(4));
  assert.equal(n.deviceId, user.state().admin);
});

test('a removed device opens no seed after its removal', async () => {
  const lib = await build.load();
  const user = await build.createUser(lib, 'bob');
  await user.add('b');
  await user.remove('b');
  const seeds = await seedsOf(user, 'b');
  assert.deepEqual(await seeds.seed(0), user.seedOf(0));
  assert.equal(await codeOf(() => seeds.seed(1)), 'account-key/absent');
  const first = await seedsOf(user, 'a');
  assert.deepEqual(await first.seed(1), user.seedOf(1));
  assert.equal(await codeOf(() => first.seed(2)), 'account-key/number');
});

test('the store founds and learns local pages', async () => {
  const lib = await build.load();
  const { openAccountStore } = await import(`${STATIC}account-store.js`);
  const user = await build.createUser(lib, 'cat');
  await user.add('b', 'full', 1);
  await user.add('s', 'storage', 1);
  const texts = user.texts();
  const backend = memoryBackend();
  const { userId } = user;
  const store = await openAccountStore({ backend, userId });
  assert.equal(store.state(), null);
  await store.found(texts[0]);
  assert.deepEqual(store.founding(), [texts[0]]);
  const page = texts.map((text, i) => ({ seq: i + 1, period: 7 + i, text }));
  const state = await store.learn(page);
  assert.equal(state.seq, 3);
  assert.deepEqual(store.periods(), [7, 8, 9]);
  const own = lib.list.deviceOf(state, user.devices.a.deviceId);
  assert.equal(own.added, 7);
  const again = await openAccountStore({ backend, userId });
  assert.deepEqual(again.state(), state);
  const gap = [{ seq: 5, period: 9, text: texts[1] }];
  assert.equal(await codeOf(() => store.learn(gap)), 'entry/prior');
  const fork = [{ seq: 2, period: 8, text: texts[2] }];
  assert.equal(await codeOf(() => store.learn(fork)), 'account/fork');
  const other = await build.createUser(lib, 'dan');
  const wrong = () => store.found(other.texts()[0]);
  assert.equal(await codeOf(wrong), 'account/exists');
  const fresh = await openAccountStore({ backend: memoryBackend(), userId });
  const foreign = () => fresh.found(other.texts()[0]);
  assert.equal(await codeOf(foreign), 'account/user');
});

test('a period from the node changes once and never goes back', async () => {
  const lib = await build.load();
  const { openAccountStore } = await import(`${STATIC}account-store.js`);
  const user = await build.createUser(lib, 'eli');
  await user.add('b');
  await user.add('c');
  await user.remove('c');
  const texts = user.texts();
  const backend = memoryBackend();
  const store = await openAccountStore({ backend, userId: user.userId });
  await store.found(texts[0]);
  const local = [{ seq: 2, period: 3, text: texts[1] }];
  await store.learn(local);
  assert.deepEqual(store.periods(), [1, 3]);
  await store.pull(await nodeOf(lib, texts.slice(0, 3), [5, 5, 8]));
  assert.deepEqual(store.periods(), [5, 5, 8]);
  assert.ok(backend.rows.every((row) => row.ordered));
  const moved = await nodeOf(lib, texts.slice(0, 3), [5, 5, 9]);
  assert.equal(await codeOf(() => store.pull(moved)), 'account/fork');
  const late = await nodeOf(lib, texts, [5, 5, 9, 9]);
  assert.equal(await codeOf(() => store.pull(late)), 'account/fork');
  const back = await nodeOf(lib, texts, [5, 5, 8, 7]);
  assert.equal(await codeOf(() => store.pull(back)), 'account/period');
  const relearn = [{ seq: 3, period: 9, text: texts[2] }];
  assert.equal(await codeOf(() => store.learn(relearn)), 'account/fork');
  const state = await store.pull(await nodeOf(lib, texts, [5, 5, 8, 8]));
  const removed = lib.list.deviceOf(state, user.devices.c.deviceId);
  assert.equal(removed.removed, 8);
  assert.deepEqual(store.periods(), [5, 5, 8, 8]);
  const again = await openAccountStore({ backend, userId: user.userId });
  assert.deepEqual(again.state(), state);
});
