'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/account-build.js');

const STATIC = '../application/static/';
const LIMIT = 2;

const codeOf = async (task) => {
  try {
    await task();
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

const nodeOf = (users) => {
  const calls = [];
  const served = new Map();
  const listOf = (user) => {
    const own = { texts: user.texts(), periods: user.periods() };
    return served.get(user.userId) ?? own;
  };
  const read = async (userId, after) => {
    calls.push({ userId, after });
    const user = users.find((item) => item.userId === userId);
    if (!user) return { record: { seq: 0, head: '' }, events: [] };
    const { texts, periods } = listOf(user);
    const events = texts.slice(after, after + LIMIT).map((text, i) => ({
      seq: after + i + 1,
      period: periods[after + i],
      text,
    }));
    const record = { seq: texts.length, head: user.state().head };
    return { record, events };
  };
  const serve = (user, texts) => {
    served.set(user.userId, { texts, periods: user.periods() });
  };
  return { read, calls, serve };
};

const shelfOf = () => {
  const rows = new Map();
  const writes = [];
  const load = async (userIds) => {
    const found = new Map();
    for (const userId of userIds) {
      const row = rows.get(userId);
      if (row !== undefined) found.set(userId, structuredClone(row));
    }
    return found;
  };
  const save = async (accounts) => {
    writes.push([...accounts.keys()].sort());
    accounts.forEach((kept, userId) => rows.set(userId, structuredClone(kept)));
  };
  return { rows, writes, load, save };
};

const setup = async () => {
  const lib = await build.load();
  const { createAccountCache } = await import(`${STATIC}account-cache.js`);
  const alice = await build.createUser(lib, 'alice');
  const bob = await build.createUser(lib, 'bob');
  await alice.add('b', 'full', 2);
  await alice.add('c', 'storage', 3);
  const node = nodeOf([alice, bob]);
  const shelf = shelfOf();
  const damages = [];
  const open = (read = node.read) =>
    createAccountCache({
      read,
      load: shelf.load,
      save: shelf.save,
      onDamage: (report) => damages.push(report),
    });
  return { alice, bob, node, shelf, damages, open };
};

test('an account is read whole once and later from its kept head', async () => {
  const { alice, bob, node, shelf, open } = await setup();
  const accounts = open();
  const states = await accounts.check([alice.userId, bob.userId]);
  assert.deepEqual(states.get(alice.userId), alice.state());
  assert.deepEqual(states.get(bob.userId), bob.state());
  const both = [alice.userId, bob.userId].sort();
  assert.deepEqual(shelf.writes, [both]);
  node.calls.length = 0;
  accounts.hint(bob.userId, bob.state().head);
  await accounts.check([alice.userId, bob.userId]);
  assert.equal(node.calls.length, 0);
  assert.equal(shelf.writes.length, 1);
  await alice.remove('b', 4);
  const later = open();
  later.hint(alice.userId, alice.state().head);
  const fresh = await later.check([alice.userId, bob.userId]);
  assert.deepEqual(fresh.get(alice.userId), alice.state());
  assert.deepEqual(fresh.get(bob.userId), bob.state());
  const afters = node.calls.map((call) => call.after);
  assert.deepEqual(afters, [2]);
  assert.deepEqual(shelf.writes[1], [alice.userId]);
});

test('the last event read must be the head the node names', async () => {
  const { alice, bob, node, damages, open } = await setup();
  const other = async (userId, after) => {
    const page = await node.read(userId, after);
    return { ...page, record: { ...page.record, head: bob.state().head } };
  };
  const code = await codeOf(() => open(other).check([alice.userId]));
  assert.equal(code, 'account/head');
  const longer = async (userId, after) => {
    const page = await node.read(userId, after);
    const record = { ...page.record, seq: page.record.seq + 1 };
    return after >= 3 ? { record, events: [] } : { ...page, record };
  };
  const short = await codeOf(() => open(longer).check([alice.userId]));
  assert.equal(short, 'account/head');
  assert.deepEqual(damages, []);
});

test('a list the node changed is refused and kept as it was', async () => {
  const { alice, bob, node, shelf, damages, open } = await setup();
  const accounts = open();
  await accounts.check([alice.userId, bob.userId]);
  const kept = alice.state();
  const texts = alice.texts().slice(0, 2).concat(bob.texts()[0]);
  node.serve(alice, texts);
  accounts.hint(alice.userId, '');
  const code = await codeOf(() => accounts.check([alice.userId, bob.userId]));
  assert.equal(code, 'account/fork');
  assert.deepEqual(damages, [{ userId: alice.userId, code: 'account/fork' }]);
  assert.equal(accounts.stateOf(alice.userId), null);
  assert.deepEqual(accounts.stateOf(bob.userId), bob.state());
  assert.equal(accounts.damageOf(alice.userId), 'account/fork');
  assert.deepEqual(shelf.rows.get(alice.userId).state, kept);
  assert.equal(shelf.rows.get(alice.userId).damaged, 'account/fork');
  node.calls.length = 0;
  const again = await codeOf(() => open().check([alice.userId]));
  assert.equal(again, 'account/fork');
  assert.equal(node.calls.length, 0);
});

test('a shorter list is refused', async () => {
  const { alice, node, shelf, damages, open } = await setup();
  await open().check([alice.userId]);
  node.serve(alice, alice.texts().slice(0, 2));
  const later = open();
  later.hint(alice.userId, '');
  const code = await codeOf(() => later.check([alice.userId]));
  assert.equal(code, 'account/back');
  assert.deepEqual(damages, [{ userId: alice.userId, code: 'account/back' }]);
  assert.equal(shelf.rows.get(alice.userId).damaged, 'account/back');
});

test('pages must continue the list of the same account', async () => {
  const { alice, bob, node, open } = await setup();
  await alice.remove('c', 4);
  const swapped = open((userId, after) => node.read(bob.userId, after));
  const code = await codeOf(() => swapped.check([alice.userId]));
  assert.equal(code, 'account/user');
  const skipping = open((userId, after) =>
    node.read(userId, after === 0 ? 0 : after + 1),
  );
  const skipped = await codeOf(() => skipping.check([alice.userId]));
  assert.equal(skipped, 'entry/prior');
  const missing = await codeOf(() => skipping.check(['f'.repeat(64)]));
  assert.equal(missing, 'account/missing');
});

test('the periods of an account never go back', async () => {
  const { alice, node, open } = await setup();
  const read = async (userId, after) => {
    const page = await node.read(userId, after);
    const events = page.events.map((event) => ({ ...event, period: 0 }));
    return after === 0 ? page : { ...page, events };
  };
  const code = await codeOf(() => open(read).check([alice.userId]));
  assert.equal(code, 'account/period');
});

test('checked accounts are kept in the storage of the device', async () => {
  const { open: openStorage } = require('globalstorage');
  const { productSchema } = await import(`${STATIC}storage-schema.js`);
  const { accountStates } = await import(`${STATIC}account-states.js`);
  const { alice, bob } = await setup();
  const storage = await openStorage({ memory: true, schema: productSchema });
  const shelf = accountStates(storage);
  const kept = { state: alice.state(), period: 3, damaged: '' };
  await shelf.save(new Map([[alice.userId, kept]]));
  const loaded = await shelf.load([alice.userId, bob.userId]);
  assert.deepEqual([...loaded.keys()], [alice.userId]);
  assert.deepEqual(loaded.get(alice.userId), kept);
  const wrong = { state: bob.state(), period: 1, damaged: '' };
  await shelf.save(new Map([[alice.userId, wrong]]));
  const refused = await shelf.load([alice.userId]);
  assert.equal(refused.size, 0);
  await storage.close();
});

const followOf = async () => {
  const { follow } = await import(`${STATIC}account-cache.js`);
  return follow;
};

const foundingOf = (user) => user.texts().map((text) => ({ text, period: 1 }));

test('own founding events take the node periods once', async () => {
  const follow = await followOf();
  const { alice, node } = await setup();
  const seen = [];
  const onEvent = async (event) => seen.push(event);
  const founding = foundingOf(alice);
  const kept = await follow(node.read, alice.userId, null, {
    founding,
    onEvent,
  });
  assert.deepEqual(kept.state, alice.state());
  assert.deepEqual(
    seen.map((event) => event.period),
    alice.periods(),
  );
  assert.deepEqual(
    seen.map((event) => event.text),
    alice.texts(),
  );
  seen.length = 0;
  const again = await follow(node.read, alice.userId, kept, { onEvent });
  assert.deepEqual(again.state, kept.state);
  assert.equal(seen.length, 0);
  const moved = async (userId, after) => {
    const page = await node.read(userId, after);
    const shift = (event) => ({ ...event, period: event.period + 1 });
    return { ...page, events: page.events.map(shift) };
  };
  const code = await codeOf(() => follow(moved, alice.userId, kept));
  assert.equal(code, 'account/fork');
});

test('own founding events must be the node list in order', async () => {
  const follow = await followOf();
  const { alice, bob, node } = await setup();
  const founding = foundingOf(alice);
  founding[1] = { text: bob.texts()[0], period: 1 };
  const other = () => follow(node.read, alice.userId, null, { founding });
  assert.equal(await codeOf(other), 'account/fork');
  const longer = [...foundingOf(alice), ...foundingOf(bob)];
  const short = () =>
    follow(node.read, alice.userId, null, { founding: longer });
  assert.equal(await codeOf(short), 'account/back');
  const back = async (userId, after) => {
    const page = await node.read(userId, after);
    const events = page.events.map((event) => ({ ...event, period: 0 }));
    return after === 0 ? page : { ...page, events };
  };
  const own = { founding: foundingOf(alice) };
  const going = () => follow(back, alice.userId, null, own);
  assert.equal(await codeOf(going), 'account/period');
});

test('a hook that throws stops the read without a damage', async () => {
  const follow = await followOf();
  const { alice, node } = await setup();
  const onEvent = async () => {
    throw Object.assign(new Error('disk'), { code: 'test/disk' });
  };
  const task = () => follow(node.read, alice.userId, null, { onEvent });
  assert.equal(await codeOf(task), 'test/disk');
});

test('the cache leaves the own account to its store', async () => {
  const { createAccountCache } = await import(`${STATIC}account-cache.js`);
  const { alice, bob, node, shelf } = await setup();
  const accounts = createAccountCache({
    read: node.read,
    load: shelf.load,
    save: shelf.save,
    onDamage: () => {},
    ownUserId: alice.userId,
  });
  const own = () => accounts.check([alice.userId]);
  assert.equal(await codeOf(own), 'account/own');
  const states = await accounts.check([bob.userId]);
  assert.deepEqual(states.get(bob.userId), bob.state());
});
