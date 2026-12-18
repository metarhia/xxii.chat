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

const memoryBackend = () => {
  const rows = [];
  return {
    load: async () => rows.map((row) => ({ ...row })),
    put: async (seq, event) => {
      rows[seq - 1] = { ...event };
    },
  };
};

const nodeOf = (lib, user) => {
  const texts = user.texts();
  const periods = user.periods();
  let period = Math.max(...periods);
  const read = async (after) => {
    const events = texts.map((text, i) => ({
      seq: i + 1,
      period: periods[i],
      text,
    }));
    const head = await lib.list.eventIdOf(texts.at(-1));
    const record = { seq: texts.length, head };
    return { record, events: events.slice(after) };
  };
  const append = async (given) => {
    const state = await lib.list.replay(texts, periods);
    await lib.list.replay(given, [], state);
    period++;
    for (const text of given) {
      texts.push(text);
      periods.push(period);
    }
    return { head: await lib.list.eventIdOf(texts.at(-1)) };
  };
  const state = () => lib.list.replay(texts, periods);
  return { read, append, state, texts };
};

const identityOf = (store, device) => {
  const { keys, deviceId } = device;
  const own = {
    deviceId,
    signPrivate: keys.signPrivate,
    encPrivate: keys.encKeys.privateKey,
    encPublic: keys.encKeys.publicKey,
  };
  return {
    useAccount: async (task) => task(store),
    use: async (task) => task(own),
  };
};

const setup = async (label = 'a') => {
  const lib = await build.load();
  const { openAccountStore } = await import(`${STATIC}account-store.js`);
  const { createAccountWriter } = await import(`${STATIC}account-writer.js`);
  const user = await build.createUser(lib, 'wes');
  await user.add('b');
  await user.add('s', 'storage');
  const node = nodeOf(lib, user);
  const open = async (device) => {
    const { userId } = user;
    const store = await openAccountStore({ backend: memoryBackend(), userId });
    await store.found(node.texts[0]);
    await store.pull(node.read);
    const identity = identityOf(store, user.devices[device]);
    const changes = [];
    const sent = [];
    const append = async (texts) => {
      sent.push(texts);
      const done = await node.append(texts).catch(async (error) => {
        if (error?.code === 'entry/prior') await store.pull(node.read);
        throw error;
      });
      await store.pull(node.read);
      return done;
    };
    const onChanged = async () => changes.push(store.state().seq);
    const writer = createAccountWriter({ identity, append, onChanged });
    return { store, writer, changes, sent };
  };
  return { lib, user, node, open, own: await open(label) };
};

test('the administrator removes devices and rotates the key', async () => {
  const { lib, user, node, own } = await setup();
  const { writer, store } = own;
  const { b, s } = user.devices;
  const before = store.state().number;
  await writer.remove({ deviceId: s.deviceId });
  assert.equal(store.state().number, before);
  await writer.remove({ deviceId: b.deviceId });
  const state = store.state();
  assert.equal(state.number, before + 1);
  assert.notEqual(lib.list.deviceOf(state, b.deviceId).removed, 0);
  assert.deepEqual(state, await node.state());
  assert.deepEqual(own.changes, [4, 5]);
  const again = () => writer.remove({ deviceId: b.deviceId });
  assert.equal(await codeOf(again), 'admin/unknown');
  const self = () => writer.remove({ deviceId: user.devices.a.deviceId });
  assert.equal(await codeOf(self), 'admin/self');
  assert.equal(await codeOf(() => writer.remove({})), 'admin/device');
});

test('only the administrator writes account events', async () => {
  const { user, open } = await setup();
  const { writer } = await open('b');
  const { s } = user.devices;
  const remove = () => writer.remove({ deviceId: s.deviceId });
  assert.equal(await codeOf(remove), 'admin/not-admin');
  const rotate = () => writer.recovery({ payload: {} });
  assert.equal(await codeOf(rotate), 'admin/not-admin');
});

test('the role goes to a full device that consents', async () => {
  const { lib, user, node, open, own } = await setup();
  const other = await open('b');
  const pop = await other.writer.consent();
  const { b, s } = user.devices;
  const wrong = () => own.writer.handOver({ to: s.deviceId, pop });
  assert.equal(await codeOf(wrong), 'admin/kind');
  await own.writer.handOver({ to: b.deviceId, pop });
  assert.equal(own.store.state().admin, b.deviceId);
  await other.store.pull(node.read);
  const removed = () => other.writer.remove({ deviceId: s.deviceId });
  assert.equal(await codeOf(removed), '');
  const view = lib.list.deviceOf(other.store.state(), s.deviceId);
  assert.notEqual(view.removed, 0);
});

test('a new recovery key replaces the throwaway one', async () => {
  const { lib, user, node, own } = await setup();
  const rescue = await build.recoveryOf(lib, 'wes-new-recovery');
  const before = own.store.state();
  await own.writer.recovery({ payload: rescue.payload });
  const state = own.store.state();
  assert.deepEqual(state.recovery, rescue.payload);
  assert.equal(state.number, before.number + 1);
  const key = JSON.parse(node.texts.at(-1)).key;
  const seed = await lib.keys.openRecovery(key, {
    userId: user.userId,
    keys: rescue.keys.enc,
  });
  const seeds = await import(`${STATIC}account-seeds.js`);
  const a = user.devices.a;
  const opened = await seeds.createSeeds({
    texts: own.store.texts(),
    deviceId: a.deviceId,
    keys: a.keys.encKeys,
  });
  assert.deepEqual(seed, await opened.current());
});

test('a write that lost its place can be made again', async () => {
  const { user, node, open, own } = await setup();
  const other = await open('a');
  const { b, s } = user.devices;
  await other.writer.remove({ deviceId: s.deviceId });
  const stale = () => own.writer.remove({ deviceId: b.deviceId });
  assert.equal(await codeOf(stale), 'entry/prior');
  await own.store.pull(node.read);
  const done = await own.writer.remove({ deviceId: b.deviceId });
  assert.equal(done.action, 'remove');
});

test('a lost add is sent again on the new head', async () => {
  const { lib, user, node, open, own } = await setup();
  const other = await open('a');
  const phone = await build.deviceOf(lib, 'wes-phone', 'Phone');
  const pop = await lib.list.signPop({
    userId: user.userId,
    action: 'add',
    device: phone.descriptor,
    signPrivate: phone.keys.signPrivate,
  });
  await other.writer.remove({ deviceId: user.devices.s.deviceId });
  const done = await own.writer.add({ device: phone.descriptor, pop });
  assert.equal(done.action, 'add');
  assert.equal(own.sent.length, 2);
  const state = await node.state();
  assert.equal(lib.list.deviceOf(state, phone.deviceId).removed, 0);
  const { createSeeds } = await import(`${STATIC}account-seeds.js`);
  const seeds = await createSeeds({
    texts: node.texts,
    deviceId: phone.deviceId,
    keys: phone.keys.encKeys,
  });
  const mine = await createSeeds({
    texts: node.texts,
    deviceId: user.devices.a.deviceId,
    keys: user.devices.a.keys.encKeys,
  });
  assert.deepEqual(await seeds.current(), await mine.current());
});

test('an add that keeps losing gives up after three resends', async () => {
  const { lib, user, node, own } = await setup();
  const phone = await build.deviceOf(lib, 'wes-late', 'Late');
  const pop = await lib.list.signPop({
    userId: user.userId,
    action: 'add',
    device: phone.descriptor,
    signPrivate: phone.keys.signPrivate,
  });
  node.append = async () => {
    throw Object.assign(new Error('lost'), { code: 'entry/prior' });
  };
  const task = () => own.writer.add({ device: phone.descriptor, pop });
  assert.equal(await codeOf(task), 'entry/prior');
  assert.equal(own.sent.length, 4);
});
