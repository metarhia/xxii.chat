'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const loadList = () => import('../application/static/account-list.js');
const loadKeys = () => import('../application/static/account-keys.js');
const loadSuite = () => import('../application/static/suite.js');
const loadCanonical = () => import('../application/static/canonical.js');
const loadIds = () => import('../application/static/ids.js');

const codeOf = async (task) => {
  try {
    await task();
    return '';
  } catch (error) {
    return error.code ?? error.message;
  }
};

const setup = async () => {
  const list = await loadList();
  const keys = await loadKeys();
  const suite = await loadSuite();
  const { b64u, parseCanonical, canonicalText } = await loadCanonical();
  const { deviceIdOf } = await loadIds();
  const device = async (name, kind = 'full') => {
    const signing = await suite.generateSigning();
    const agreement = await suite.generateAgreement();
    const deviceId = await deviceIdOf(signing.publicKey);
    const descriptor = {
      v: 1,
      deviceId,
      sign: b64u(signing.publicKey),
      enc: b64u(agreement.publicKey),
      name,
      kind,
    };
    const signPrivate = signing.privateKey;
    return { deviceId, descriptor, signPrivate, keys: agreement };
  };
  const recoveryOf = async () => {
    const signing = await suite.generateSigning();
    const agreement = await suite.generateAgreement();
    const recovery = {
      sign: b64u(signing.publicKey),
      enc: b64u(agreement.publicKey),
    };
    return { recovery, signPrivate: signing.privateKey, keys: agreement };
  };
  const first = await device('First');
  const rescue = await recoveryOf();
  const genesis = await list.createGenesis({
    device: first.descriptor,
    signPrivate: first.signPrivate,
    recovery: rescue.recovery,
  });
  const ctx = { list, keys, device, recoveryOf, first, rescue, genesis };
  return { ...ctx, parseCanonical, canonicalText };
};

const popOf = (ctx, state, device, action, descriptor = device.descriptor) =>
  ctx.list.signPop({
    userId: state.userId,
    device: descriptor,
    action,
    signPrivate: device.signPrivate,
  });

const addOf = async (ctx, state, device, seed, issuer = ctx.first) => {
  const pop = await popOf(ctx, state, device, 'add');
  return ctx.list.createAdd({
    state,
    issuer: issuer.deviceId,
    signPrivate: issuer.signPrivate,
    device: device.descriptor,
    pop,
    seed,
  });
};

test('the genesis founds the account with key number 0', async () => {
  const ctx = await setup();
  const { list, keys, first, genesis } = ctx;
  const { state } = await list.startState(genesis.text, 7);
  assert.equal(state.userId, genesis.eventId);
  assert.equal(state.head, genesis.eventId);
  assert.equal(state.seq, 1);
  assert.equal(state.number, 0);
  assert.equal(state.admin, first.deviceId);
  assert.deepEqual(list.fullDevices(state), [first.deviceId]);
  assert.equal(list.deviceOf(state, first.deviceId).added, 7);
  const record = ctx.parseCanonical(genesis.text);
  const own = { userId: '', deviceId: first.deviceId, keys: first.keys };
  assert.deepEqual(await keys.openKey(record.key, own), genesis.seed);
  assert.equal(await list.eventIdOf(genesis.text), genesis.eventId);
  const copy = JSON.parse(JSON.stringify(state));
  assert.deepEqual(copy, state);
});

test('a full device gets the current seed, a storage one none', async () => {
  const ctx = await setup();
  const { list, keys, genesis } = ctx;
  const phone = await ctx.device('Phone');
  const vault = await ctx.device('Vault', 'storage');
  const added = await addOf(ctx, genesis.state, phone, genesis.seed);
  const stored = await addOf(ctx, added.state, vault, genesis.seed);
  const { state } = stored;
  assert.equal(state.seq, 3);
  assert.equal(state.number, 0);
  const ids = [ctx.first.deviceId, phone.deviceId].toSorted();
  assert.deepEqual(list.fullDevices(state), ids);
  assert.equal(list.deviceOf(state, vault.deviceId).kind, 'storage');
  const record = ctx.parseCanonical(added.text);
  const seal = [phone.deviceId, ...record.seal];
  const key = { ...ctx.parseCanonical(genesis.text).key, seals: [seal] };
  const options = { userId: state.userId, deviceId: phone.deviceId };
  const opened = await keys.openKey(key, { ...options, keys: phone.keys });
  assert.deepEqual(opened, genesis.seed);
  assert.equal(Object.hasOwn(ctx.parseCanonical(stored.text), 'seal'), false);
});

test('an event must name the head before it', async () => {
  const ctx = await setup();
  const { list, genesis } = ctx;
  const phone = await ctx.device('Phone');
  const tablet = await ctx.device('Tablet');
  const one = await addOf(ctx, genesis.state, phone, genesis.seed);
  const two = await addOf(ctx, genesis.state, tablet, genesis.seed);
  const code = await codeOf(() => list.applyEvent(one.state, two.text));
  assert.equal(code, 'entry/prior');
  const again = await addOf(ctx, one.state, tablet, genesis.seed);
  const pop = ctx.parseCanonical(two.text).pop;
  assert.equal(ctx.parseCanonical(again.text).pop, pop);
  assert.equal(again.state.seq, 3);
});

test('only the administrator issues events', async () => {
  const ctx = await setup();
  const { list, genesis } = ctx;
  const phone = await ctx.device('Phone');
  const tablet = await ctx.device('Tablet');
  const one = await addOf(ctx, genesis.state, phone, genesis.seed);
  const code = await codeOf(() =>
    addOf(ctx, one.state, tablet, genesis.seed, phone),
  );
  assert.equal(code, 'account/issuer');
  const record = ctx.parseCanonical(one.text);
  const forged = ctx.canonicalText({ ...record, issuer: phone.deviceId });
  const replay = () => list.applyEvent(genesis.state, forged);
  assert.equal(await codeOf(replay), 'account/issuer');
});

test('a pop is checked for the device and the action', async () => {
  const ctx = await setup();
  const { list, genesis } = ctx;
  const phone = await ctx.device('Phone');
  const state = genesis.state;
  const pop = await popOf(ctx, state, phone, 'admin');
  const task = () =>
    list.createAdd({
      state,
      issuer: ctx.first.deviceId,
      signPrivate: ctx.first.signPrivate,
      device: phone.descriptor,
      pop,
      seed: genesis.seed,
    });
  assert.equal(await codeOf(task), 'account/pop');
});

test('a pop binds the whole descriptor it was made for', async () => {
  const ctx = await setup();
  const { list, genesis } = ctx;
  const state = genesis.state;
  const phone = await ctx.device('Phone');
  const other = await ctx.device('Other');
  const addPop = await popOf(ctx, state, phone, 'add');
  const recoverPop = await popOf(ctx, state, phone, 'recover');
  const issuer = { issuer: ctx.first.deviceId };
  const signer = { ...issuer, signPrivate: ctx.first.signPrivate };
  const add = (device) => () =>
    list.createAdd({
      state,
      ...signer,
      device,
      pop: addPop,
      seed: genesis.seed,
    });
  const recover = (device) => () =>
    list.createRecover({
      state,
      recoveryPrivate: ctx.rescue.signPrivate,
      device,
      pop: recoverPop,
      keep: [],
      recovery: ctx.rescue.recovery,
      seed: genesis.seed,
    });
  const enc = { ...phone.descriptor, enc: other.descriptor.enc };
  const name = { ...phone.descriptor, name: 'Evil twin' };
  const kind = { ...phone.descriptor, kind: 'storage' };
  for (const device of [enc, name, kind]) {
    assert.equal(await codeOf(add(device)), 'account/pop');
  }
  for (const device of [enc, name]) {
    assert.equal(await codeOf(recover(device)), 'account/pop');
  }
  assert.equal(await codeOf(add(phone.descriptor)), '');
  assert.equal(await codeOf(recover(phone.descriptor)), '');
  const bare = () =>
    list.signPop({
      userId: state.userId,
      deviceId: phone.deviceId,
      action: 'add',
      signPrivate: phone.signPrivate,
    });
  assert.equal(await codeOf(bare), 'account/pop');
});

test('removing a full device moves to a new number', async () => {
  const ctx = await setup();
  const { list, keys, genesis } = ctx;
  const phone = await ctx.device('Phone');
  const vault = await ctx.device('Vault', 'storage');
  const one = await addOf(ctx, genesis.state, phone, genesis.seed);
  const two = await addOf(ctx, one.state, vault, genesis.seed);
  const base = { issuer: ctx.first.deviceId };
  const signPrivate = ctx.first.signPrivate;
  const dropVault = await list.createRemove({
    ...base,
    state: two.state,
    signPrivate,
    deviceId: vault.deviceId,
  });
  assert.equal(dropVault.state.number, 0);
  assert.equal(dropVault.seed, null);
  const dropPhone = await list.createRemove({
    ...base,
    state: dropVault.state,
    signPrivate,
    deviceId: phone.deviceId,
    seed: genesis.seed,
  });
  const { state } = dropPhone;
  assert.equal(state.number, 1);
  assert.deepEqual(list.fullDevices(state), [ctx.first.deviceId]);
  assert.notEqual(list.deviceOf(state, phone.deviceId).removed, 0);
  const key = ctx.parseCanonical(dropPhone.text).key;
  const own = { userId: state.userId, deviceId: ctx.first.deviceId };
  const seed = await keys.openKey(key, { ...own, keys: ctx.first.keys });
  assert.deepEqual(seed, dropPhone.seed);
  const priorPublic = ctx.parseCanonical(genesis.text).key.public;
  const prior = { userId: state.userId, seed, priorPublic };
  assert.deepEqual(await keys.openPrior(key, prior), genesis.seed);
  const absent = { ...own, deviceId: phone.deviceId, keys: phone.keys };
  assert.equal(
    await codeOf(() => keys.openKey(key, absent)),
    'account-key/absent',
  );
});

test('a key for the wrong devices is refused', async () => {
  const ctx = await setup();
  const { list, keys, genesis } = ctx;
  const phone = await ctx.device('Phone');
  const one = await addOf(ctx, genesis.state, phone, genesis.seed);
  const { state } = one;
  const devices = list.fullDevices(state).map((deviceId) => ({
    deviceId,
    enc: list.deviceOf(state, deviceId).enc,
  }));
  const made = await keys.makeKey({
    userId: state.userId,
    number: 1,
    devices,
    recovery: state.recovery.enc,
    priorSeed: genesis.seed,
  });
  const body = {
    v: 2,
    userId: state.userId,
    prev: state.head,
    action: 'remove',
    issuer: ctx.first.deviceId,
    deviceId: phone.deviceId,
    key: made.key,
  };
  const suite = await loadSuite();
  const { b64u } = await loadCanonical();
  const signature = await suite.sign(
    ctx.first.signPrivate,
    'event',
    body,
    8192,
  );
  const text = ctx.canonicalText({ ...body, sig: b64u(signature) });
  assert.equal(await codeOf(() => list.applyEvent(state, text)), 'account/key');
});

test('a removed device is not added again, even with its old pop', async () => {
  const ctx = await setup();
  const { list, genesis } = ctx;
  const phone = await ctx.device('Phone');
  const one = await addOf(ctx, genesis.state, phone, genesis.seed);
  const removed = await list.createRemove({
    state: one.state,
    issuer: ctx.first.deviceId,
    signPrivate: ctx.first.signPrivate,
    deviceId: phone.deviceId,
    seed: genesis.seed,
  });
  const record = ctx.parseCanonical(one.text);
  const task = () =>
    list.createAdd({
      state: removed.state,
      issuer: ctx.first.deviceId,
      signPrivate: ctx.first.signPrivate,
      device: phone.descriptor,
      pop: record.pop,
      seed: removed.seed,
    });
  assert.equal(await codeOf(task), 'account/known-device');
});

test('remove of the administrator is refused', async () => {
  const ctx = await setup();
  const { list, genesis } = ctx;
  const task = () =>
    list.createRemove({
      state: genesis.state,
      issuer: ctx.first.deviceId,
      signPrivate: ctx.first.signPrivate,
      deviceId: ctx.first.deviceId,
      seed: genesis.seed,
    });
  assert.equal(await codeOf(task), 'account/admin');
});

test('the administrator role moves to a full device', async () => {
  const ctx = await setup();
  const { list, genesis } = ctx;
  const phone = await ctx.device('Phone');
  const vault = await ctx.device('Vault', 'storage');
  const one = await addOf(ctx, genesis.state, phone, genesis.seed);
  const two = await addOf(ctx, one.state, vault, genesis.seed);
  const handOver = async (state, target) =>
    list.createAdmin({
      state,
      issuer: ctx.first.deviceId,
      signPrivate: ctx.first.signPrivate,
      to: target.deviceId,
      pop: await popOf(ctx, state, target, 'admin'),
    });
  assert.equal(
    await codeOf(() => handOver(two.state, vault)),
    'account/device',
  );
  const moved = await handOver(two.state, phone);
  assert.equal(moved.state.admin, phone.deviceId);
  const removed = await list.createRemove({
    state: moved.state,
    issuer: phone.deviceId,
    signPrivate: phone.signPrivate,
    deviceId: ctx.first.deviceId,
    seed: genesis.seed,
  });
  assert.deepEqual(list.fullDevices(removed.state), [phone.deviceId]);
});

test('a new recovery code seals a new number for it', async () => {
  const ctx = await setup();
  const { list, keys, genesis } = ctx;
  const fresh = await ctx.recoveryOf();
  const rotated = await list.createRecovery({
    state: genesis.state,
    issuer: ctx.first.deviceId,
    signPrivate: ctx.first.signPrivate,
    recovery: fresh.recovery,
    seed: genesis.seed,
  });
  const { state } = rotated;
  assert.equal(state.number, 1);
  assert.deepEqual(state.recovery, fresh.recovery);
  const key = ctx.parseCanonical(rotated.text).key;
  const options = { userId: state.userId, keys: fresh.keys };
  assert.deepEqual(await keys.openRecovery(key, options), rotated.seed);
  const old = { userId: state.userId, keys: ctx.rescue.keys };
  assert.equal(
    await codeOf(() => keys.openRecovery(key, old)),
    'account-key/open',
  );
});

test('after recover the new device is the administrator', async () => {
  const ctx = await setup();
  const { list, keys, genesis } = ctx;
  const phone = await ctx.device('Phone');
  const vault = await ctx.device('Vault', 'storage');
  const one = await addOf(ctx, genesis.state, phone, genesis.seed);
  const two = await addOf(ctx, one.state, vault, genesis.seed);
  const laptop = await ctx.device('Laptop');
  const fresh = await ctx.recoveryOf();
  const recovered = await list.createRecover({
    state: two.state,
    recoveryPrivate: ctx.rescue.signPrivate,
    device: laptop.descriptor,
    pop: await popOf(ctx, two.state, laptop, 'recover'),
    keep: [vault.deviceId],
    recovery: fresh.recovery,
    seed: genesis.seed,
  });
  const { state } = recovered;
  assert.equal(state.admin, laptop.deviceId);
  assert.equal(state.number, 1);
  assert.deepEqual(list.fullDevices(state), [laptop.deviceId]);
  assert.equal(list.deviceOf(state, vault.deviceId).removed, 0);
  assert.notEqual(list.deviceOf(state, phone.deviceId).removed, 0);
  assert.notEqual(list.deviceOf(state, ctx.first.deviceId).removed, 0);
  const key = ctx.parseCanonical(recovered.text).key;
  const own = { userId: state.userId, deviceId: laptop.deviceId };
  const opened = await keys.openKey(key, { ...own, keys: laptop.keys });
  assert.deepEqual(opened, recovered.seed);
  const again = list.createRecover({
    state,
    recoveryPrivate: fresh.signPrivate,
    device: phone.descriptor,
    pop: await popOf(ctx, state, phone, 'recover'),
    keep: [],
    recovery: fresh.recovery,
    seed: recovered.seed,
  });
  assert.equal(await codeOf(() => again), 'account/known-device');
});

test('replay gives the state of the events applied in turn', async () => {
  const ctx = await setup();
  const { list, genesis } = ctx;
  const phone = await ctx.device('Phone');
  const one = await addOf(ctx, genesis.state, phone, genesis.seed);
  const state = await list.replay([genesis.text, one.text]);
  assert.deepEqual(state, one.state);
  const before = JSON.stringify(genesis.state);
  await list.applyEvent(genesis.state, one.text, 3);
  assert.equal(JSON.stringify(genesis.state), before);
});

test('malformed and oversized events are refused', async () => {
  const ctx = await setup();
  const { list, genesis } = ctx;
  const record = ctx.parseCanonical(genesis.text);
  const extra = ctx.canonicalText({ ...record, extra: 1 });
  assert.equal(await codeOf(() => list.readEvent(extra)), 'account/shape');
  const big = ctx.canonicalText({ ...record, pad: 'x'.repeat(9000) });
  assert.equal(await codeOf(() => list.readEvent(big)), 'account/size');
  const other = ctx.canonicalText({
    ...record,
    device: { ...record.device, kind: 'desktop' },
  });
  assert.equal(await codeOf(() => list.readEvent(other)), 'account/shape');
  const lost = { ...genesis.state, userId: 'c'.repeat(64) };
  const phone = await ctx.device('Phone');
  const one = await addOf(ctx, genesis.state, phone, genesis.seed);
  assert.equal(
    await codeOf(() => list.applyEvent(lost, one.text)),
    'account/user',
  );
});

test('a device is full only between its periods', async () => {
  const ctx = await setup();
  const { list, genesis } = ctx;
  const phone = await ctx.device('Phone');
  const vault = await ctx.device('Vault', 'storage');
  const one = await addOf(ctx, genesis.state, phone, genesis.seed);
  const two = await addOf(ctx, one.state, vault, genesis.seed);
  const later = await list.applyEvent(genesis.state, one.text, 5);
  const removal = await list.createRemove({
    state: later.state,
    issuer: ctx.first.deviceId,
    signPrivate: ctx.first.signPrivate,
    deviceId: phone.deviceId,
    seed: genesis.seed,
  });
  const removed = await list.applyEvent(later.state, removal.text, 9);
  const { state } = removed;
  assert.equal(list.isFullAt(state, phone.deviceId, 4), false);
  assert.equal(list.isFullAt(state, phone.deviceId, 5), true);
  assert.equal(list.isFullAt(state, phone.deviceId, 9), true);
  assert.equal(list.isFullAt(state, phone.deviceId, 10), false);
  assert.equal(list.isFullAt(two.state, vault.deviceId, 0), false);
});

test('a fixture account replays through every action', async () => {
  const build = require('./fixtures/multi-device/account-build.js');
  const lib = await build.load();
  const user = await build.createUser(lib, 'ada');
  await user.add('b', 'full', 2);
  await user.add('s', 'storage', 3);
  await user.rotate(4);
  await user.handOver('b', 5);
  await user.remove('a', 6);
  const n = await user.recover('n', ['s'], 7);
  const state = user.state();
  assert.equal(state.seq, 7);
  assert.equal(state.number, 3);
  assert.equal(state.admin, n.deviceId);
  assert.deepEqual(lib.list.fullDevices(state), [n.deviceId]);
  const replayed = await lib.list.replay(user.texts(), user.periods());
  assert.deepEqual(replayed, state);
  const lookup = build.lookupOf(user);
  assert.deepEqual(await lookup(user.userId), state);
  assert.equal(await lookup('f'.repeat(64)), null);
  const pair = await user.pairOf(3);
  const { b64u } = lib.canonical;
  assert.equal(b64u(pair.publicKey), state.public);
});

test('an account recovers after 200 former devices', async () => {
  const build = require('./fixtures/multi-device/account-build.js');
  const lib = await build.load();
  const user = await build.createUser(lib, 'eve');
  for (let i = 0; i < 200; i++) {
    await user.add(`s${i}`, 'storage');
    await user.remove(`s${i}`);
  }
  const fresh = await user.recover('n');
  const state = user.state();
  assert.equal(state.admin, fresh.deviceId);
  assert.equal(state.devices.length, 202);
  assert.deepEqual(lib.list.fullDevices(state), [fresh.deviceId]);
});

test('an account allows 32 devices at one time', async () => {
  const build = require('./fixtures/multi-device/account-build.js');
  const lib = await build.load();
  const user = await build.createUser(lib, 'kim');
  for (let i = 1; i < lib.list.MAX_DEVICES; i++) {
    await user.add(`s${i}`, 'storage');
  }
  const code = await codeOf(() => user.add('extra', 'storage'));
  assert.equal(code, 'account/device');
  await user.remove('s1');
  await user.add('extra', 'storage');
  assert.equal(user.state().devices.length, lib.list.MAX_DEVICES + 1);
});

test('replay in pages goes on from a kept state', async () => {
  const build = require('./fixtures/multi-device/account-build.js');
  const lib = await build.load();
  const user = await build.createUser(lib, 'joe');
  await user.add('b', 'full', 2);
  await user.add('s', 'storage', 3);
  await user.remove('b', 4);
  await user.rotate(5);
  const texts = user.texts();
  const periods = user.periods();
  const { replay } = lib.list;
  const kept = await replay(texts.slice(0, 2), periods.slice(0, 2));
  const tail = await replay(texts.slice(2), periods.slice(2), kept);
  assert.deepEqual(tail, user.state());
  const again = await replay(texts.slice(2, 4), periods.slice(2, 4), kept);
  const rest = await replay(texts.slice(4), periods.slice(4), again);
  assert.deepEqual(rest, user.state());
  const late = () => replay(texts.slice(3), periods.slice(3), kept);
  assert.equal(await codeOf(late), 'entry/prior');
});
