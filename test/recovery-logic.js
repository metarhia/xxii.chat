'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/membership-build.js');
const fixture = require('./fixtures/multi-device/recovery.json');
const chainFixture = require('./fixtures/multi-device/membership-chain.json');

const errorOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

const setup = async () => {
  const lib = await build.addRecovery(await build.addStore(await build.load()));
  const chain = await build.chain(lib);
  return { lib, ...chain };
};

const storeOf = async (ctx, count = ctx.events.length) => {
  const { lib, w, events } = ctx;
  const backend = lib.store.createMemoryBackend();
  await lib.store.initStore({ backend, genesis: w.genesis.text });
  const store = await lib.store.openStore({ backend });
  for (const text of events.slice(0, count)) await store.submit(text);
  return { backend, store };
};

const extraDevice = (ctx, label) =>
  build.deviceOf(ctx.lib, label, 'Extra', 'desktop');

const recoverWith = (ctx, state, device, options = {}) => {
  const { lib, w } = ctx;
  const { signer = w.r2, gen = state.gen + 1, keep = [] } = options;
  return lib.recovery.createRecover({
    state,
    gen,
    keys: signer.keys,
    device: {
      record: device.record,
      signPrivate: device.keys.signPrivate,
      encKeys: device.keys.encKeys,
    },
    perms: options.perms ?? ctx.lib.records.INTERACTIVE_PERMS,
    keep,
    recovery: options.recovery ?? ctx.lib.keys.payloadOf(w.r1.keys),
    epoch: options.epoch,
    time: build.created + (options.n ?? 200),
  });
};

test('recovery package round trips and tolerates copying noise', async () => {
  const { lib, w } = await setup();
  const { recovery } = lib;
  const text = await recovery.exportPackage(w.r2.secret);
  assert.equal(text, fixture.packageCurrent);
  assert.match(text, /^XXII-RC1(-[A-Z2-7]{5}){12}$/);
  assert.deepEqual(await recovery.importPackage(text), w.r2.secret);
  const lower = ` ${text.toLowerCase()}\n`;
  assert.deepEqual(await recovery.importPackage(lower), w.r2.secret);
  const flat = text.replaceAll('-', ' ');
  assert.deepEqual(await recovery.importPackage(flat), w.r2.secret);
  assert.equal(await recovery.exportPackage(w.r1.secret), fixture.packageFirst);
  assert.equal(lib.canonical.hex(w.r2.secret), fixture.secretCurrent);
});

test('damaged recovery packages are rejected', async () => {
  const { lib } = await setup();
  const { recovery } = lib;
  const text = fixture.packageCurrent;
  const flip = (index) => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const char = text[index];
    const other = alphabet[(alphabet.indexOf(char) + 1) % 32];
    return text.slice(0, index) + other + text.slice(index + 1);
  };
  const cases = {
    'package/checksum': flip(12),
    'package/label': text.replace('XXII-RC1', 'XXII-RC2'),
    'package/length': text.slice(0, -6),
    'package/alphabet': text.replace('A', '1'),
    'package/text': text + 'A'.repeat(300),
  };
  for (const [code, input] of Object.entries(cases)) {
    assert.equal(await errorOf(recovery.importPackage(input)), code, code);
  }
  const padding = text.slice(0, -1) + 'B';
  const code = await errorOf(recovery.importPackage(padding));
  assert.ok(['package/padding', 'package/checksum'].includes(code));
  assert.equal(await errorOf(recovery.importPackage(7)), 'package/text');
});

test('the credential is separate from every device key', async () => {
  const { lib, w } = await setup();
  const { canonical } = lib;
  const recoveryPublic = canonical.hex(w.r1.keys.sign.publicKey);
  const encPublic = canonical.hex(w.r1.keys.enc.publicKey);
  for (const device of Object.values(w.devices)) {
    assert.notEqual(canonical.hex(device.keys.signPublic), recoveryPublic);
    assert.notEqual(canonical.hex(device.keys.encPublic), encPublic);
  }
  const fingerprint = await lib.recovery.fingerprintOf(
    w.r1.keys.sign.publicKey,
  );
  assert.match(fingerprint, /^([0-9a-f]{4} ){3}[0-9a-f]{4}$/);
  const other = await lib.recovery.fingerprintOf(w.r2.keys.sign.publicKey);
  assert.notEqual(fingerprint, other);
});

test('rehearsal checks the credential and changes nothing', async () => {
  const ctx = await setup();
  const { lib, state } = ctx;
  const { store } = await storeOf(ctx);
  const before = await store.status();
  const ok = await lib.recovery.rehearse(fixture.packageCurrent, state);
  assert.equal(ok.registered, true);
  assert.equal(ok.matchesSign, true);
  assert.equal(ok.matchesEnc, true);
  assert.equal(ok.serial, 1);
  const old = await lib.recovery.rehearse(fixture.packageFirst, state);
  assert.equal(old.matchesSign, false);
  assert.equal(old.matchesEnc, false);
  const bad = lib.recovery.rehearse('XXII-RC1-AAAAA', state);
  assert.equal(await errorOf(bad), 'package/length');
  const after = await store.status();
  assert.equal(after.head, before.head);
  assert.equal(after.count, before.count);
  assert.equal(after.state.recoverySerial, before.state.recoverySerial);
  const solo = ctx.states[0];
  const none = { ...solo, recovery: null };
  const report = await lib.recovery.rehearse(fixture.packageCurrent, none);
  assert.equal(report.registered, false);
  assert.equal(report.matchesSign, false);
});

test('recovery installs a new admin on a fresh device', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { n, a, b } = w.devices;
  const result = await recoverWith(ctx, state, n, { n: 20 });
  assert.equal(result.text, fixture.recoverBasedOnHead);
  assert.equal(result.eventId, fixture.recoverEventId);
  const next = result.state;
  assert.equal(next.admin, n.deviceId);
  assert.equal(next.gen, 1);
  assert.equal(next.seq, state.seq + 1);
  assert.equal(next.epoch, state.epoch + 1);
  assert.deepEqual([...next.devices.keys()], [n.deviceId]);
  assert.ok(next.revoked.has(a.deviceId));
  assert.ok(next.revoked.has(b.deviceId));
  assert.equal(next.recoverySerial, 2);
  assert.equal(next.recovery.serial, 2);
  assert.equal(
    next.recovery.sign,
    lib.canonical.b64u(w.r1.keys.sign.publicKey),
  );
  const record = result.record;
  assert.equal(record.issuer, 'recovery');
  assert.equal(record.payload.based, state.head);
  const replay = await lib.membership.replay(chainFixture.genesis, [
    ...chainFixture.events,
    fixture.recoverBasedOnHead,
  ]);
  assert.deepEqual(
    lib.membership.stateSummary(replay.state),
    fixture.recoverState,
  );
});

test('recovery signs with the recovery key and no device key', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { n } = w.devices;
  const { canonical, suite } = lib;
  const result = await recoverWith(ctx, state, n);
  const { sig, ...body } = result.record;
  const verifies = (publicKey) =>
    suite.verify(publicKey, 'event', body, canonical.unb64u(sig), 4096);
  assert.equal(await verifies(w.r2.keys.sign.publicKey), true);
  for (const device of Object.values(w.devices)) {
    assert.equal(await verifies(device.keys.signPublic), false);
  }
  const text = result.text;
  assert.ok(!text.includes('PRIVATE'));
  const keepOld = await recoverWith(ctx, state, n, {
    keep: [w.devices.b.deviceId],
  });
  assert.equal(keepOld.state.devices.size, 2);
  assert.ok(keepOld.state.devices.has(w.devices.b.deviceId));
  assert.ok(keepOld.state.revoked.has(w.devices.a.deviceId));
  assert.equal(keepOld.state.admin, n.deviceId);
});

test('recovery rejects wrong keys, stale serials and bad inputs', async () => {
  const ctx = await setup();
  const { lib, w, state, states } = ctx;
  const { n, a, c } = w.devices;
  const wrong = recoverWith(ctx, state, n, { signer: w.r1 });
  assert.equal(await errorOf(wrong), 'recover/credential');
  const early = states[4];
  assert.equal(early.recovery.serial, 0);
  const staleKey = await recoverWith(ctx, early, n, { signer: w.r1 });
  assert.equal(staleKey.state.admin, n.deviceId);
  const keepRevoked = recoverWith(ctx, state, n, { keep: [c.deviceId] });
  assert.equal(await errorOf(keepRevoked), 'recover/keep');
  const known = recoverWith(ctx, state, a);
  assert.equal(await errorOf(known), 'recover/known-device');
  const epoch = recoverWith(ctx, state, n, { epoch: state.epoch });
  assert.equal(await errorOf(epoch), 'recover/epoch');
  const gen = recoverWith(ctx, state, n, { gen: state.gen });
  assert.equal(await errorOf(gen), 'event/gen');
  const none = { ...state, recovery: null };
  const unregistered = recoverWith(ctx, none, n);
  assert.equal(await errorOf(unregistered), 'recover/unregistered');
  const good = await recoverWith(ctx, state, n);
  const forged = JSON.parse(good.text);
  forged.payload.perms = ['relay'];
  const text = lib.canonical.canonicalText(forged);
  const code = await errorOf(lib.membership.applyEvent(state, text));
  assert.equal(code, 'event/signature');
  const otherEpoch = await recoverWith(ctx, state, n, { epoch: 9 });
  const wrongPop = lib.membership.createEvent({
    state,
    gen: 1,
    issuer: 'recovery',
    signPrivate: w.r2.keys.sign.privateKey,
    action: 'recover',
    payload: { ...good.record.payload, pop: otherEpoch.record.payload.pop },
  });
  assert.equal(await errorOf(wrongPop), 'recover/pop');
});

test('a recovery proof cannot be replayed or reused', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { n } = w.devices;
  const first = await recoverWith(ctx, state, n);
  const again = lib.membership.applyEvent(first.state, first.text);
  assert.equal(await errorOf(again), 'event/prev');
  const m = await extraDevice(ctx, 'device-m');
  const second = await recoverWith(ctx, first.state, m, {
    signer: w.r2,
    gen: 2,
    epoch: first.state.epoch + 1,
  }).catch((error) => error);
  assert.equal(second.code, 'recover/credential');
  const rotated = await recoverWith(ctx, first.state, m, {
    signer: w.r1,
    gen: 2,
    epoch: first.state.epoch + 1,
  });
  assert.equal(rotated.state.gen, 2);
  assert.equal(rotated.state.admin, m.deviceId);
  const crossUser = JSON.parse(first.text);
  crossUser.userId = '1'.repeat(64);
  const text = lib.canonical.canonicalText(crossUser);
  assert.equal(
    await errorOf(lib.membership.applyEvent(state, text)),
    'event/user',
  );
  const popOnly = JSON.parse(first.text);
  popOnly.payload.epoch += 1;
  const moved = lib.canonical.canonicalText(popOnly);
  assert.equal(
    await errorOf(lib.membership.applyEvent(state, moved)),
    'event/signature',
  );
});

test('rotation invalidates the previous credential', async () => {
  const ctx = await setup();
  const { lib, w, state, states } = ctx;
  const { n } = w.devices;
  const rotated = await recoverWith(ctx, state, n, { signer: w.r1 }).catch(
    (error) => error,
  );
  assert.equal(rotated.code, 'recover/credential');
  const b = w.devices.b;
  const cleared = await lib.membership.createRotateRecovery({
    state,
    issuer: b.deviceId,
    signPrivate: b.keys.signPrivate,
    recovery: null,
  });
  const dead = recoverWith(ctx, cleared.state, n);
  assert.equal(await errorOf(dead), 'recover/unregistered');
  const forged = await lib.membership
    .createEvent({
      state: states[4],
      issuer: 'recovery',
      signPrivate: w.r2.keys.sign.privateKey,
      action: 'recover',
      gen: 1,
      payload: {
        based: states[4].head,
        serial: 0,
        device: n.record,
        perms: ['relay'],
        pop: 'A'.repeat(86),
        epoch: 9,
        keep: [],
        recovery: null,
      },
    })
    .catch((error) => error);
  assert.equal(forged.code, 'event/signature');
});

test('a verifier that knows the rotation rejects stale recovery', async () => {
  const ctx = await setup();
  const { w, states } = ctx;
  const { n } = w.devices;
  const stale = await recoverWith(ctx, states[4], n, { signer: w.r1 });
  const full = await storeOf(ctx);
  const code = await errorOf(full.store.submit(stale.text));
  assert.equal(code, 'recover/stale');
  assert.equal((await full.store.status()).gen, 0);
  const behind = await storeOf(ctx, 5);
  const result = await behind.store.submit(stale.text);
  assert.equal(result.status, 'accepted');
  assert.equal(result.gen, 1);
});

test('a recovery moves the store to the new generation', async () => {
  const ctx = await setup();
  const { lib, w, states } = ctx;
  const { n } = w.devices;
  const { store } = await storeOf(ctx);
  const recovered = await recoverWith(ctx, ctx.state, n);
  const result = await store.submit(recovered.text);
  assert.equal(result.status, 'accepted');
  assert.equal(result.gen, 1);
  assert.equal(result.state.admin, n.deviceId);
  assert.equal(result.conflict, null);
  const late = await lib.membership.createCheckpoint({
    state: states[7],
    issuer: w.devices.b.deviceId,
    signPrivate: w.devices.b.keys.signPrivate,
    scope: 'personal',
    epoch: 0,
    count: 1,
    root: '00'.repeat(32),
    time: build.created + 300,
  });
  const orphan = await store.submit(late.text);
  assert.equal(orphan.status, 'orphan');
  assert.equal(orphan.state.admin, n.deviceId);
  assert.deepEqual(orphan.orphans, [late.eventId]);
});

test('competing recoveries stop key distribution until resolved', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { n } = w.devices;
  const m = await extraDevice(ctx, 'device-m');
  const one = await recoverWith(ctx, state, n, { n: 1 });
  const two = await recoverWith(ctx, state, m, { n: 2 });
  const ids = [one.eventId, two.eventId].sort();
  const forward = await storeOf(ctx);
  await forward.store.submit(one.text);
  const clash = await forward.store.submit(two.text);
  assert.equal(clash.status, 'conflict');
  assert.equal(clash.conflict.kind, 'recovery');
  assert.deepEqual(clash.conflict.events, ids);
  assert.equal(clash.conflict.at, state.head);
  assert.equal(clash.mutable, false);
  assert.equal(clash.distribution, false);
  assert.equal(clash.head, state.head);
  assert.equal(clash.state.admin, w.devices.b.deviceId);
  const backward = await storeOf(ctx);
  await backward.store.submit(two.text);
  const flipped = await backward.store.submit(one.text);
  assert.deepEqual(flipped.conflict, clash.conflict);
  assert.equal(flipped.head, clash.head);
  const mine = await lib.membership.createCheckpoint({
    state: clash.state,
    issuer: w.devices.b.deviceId,
    signPrivate: w.devices.b.keys.signPrivate,
    scope: 'personal',
    epoch: 0,
    count: 1,
    root: '00'.repeat(32),
    time: build.created + 400,
  });
  const local = forward.store.submit(mine.text, { local: true });
  assert.equal(await errorOf(local), 'store/conflict');
  const remote = await forward.store.submit(mine.text);
  assert.equal(remote.status, 'orphan');
  assert.equal(remote.conflict.kind, 'recovery');
  const resolver = await extraDevice(ctx, 'device-r');
  const resolved = await recoverWith(ctx, clash.state, resolver, {
    gen: 2,
    signer: w.r2,
    n: 3,
  });
  const done = await forward.store.submit(resolved.text);
  assert.equal(done.status, 'accepted');
  assert.equal(done.conflict, null);
  assert.equal(done.gen, 2);
  assert.equal(done.state.admin, resolver.deviceId);
  assert.equal(done.mutable, true);
  assert.equal(done.distribution, true);
  assert.deepEqual(done.orphans, [...ids, mine.eventId].sort());
  const sameOrder = await backward.store.submit(resolved.text);
  assert.equal(sameOrder.state.admin, resolver.deviceId);
  assert.equal(sameOrder.head, done.head);
});

test('a recovery above a fork resolves it', async () => {
  const ctx = await setup();
  const { lib, w, states } = ctx;
  const { a, c, n } = w.devices;
  const { store } = await storeOf(ctx, 1);
  const state = states[0];
  const perms = ['relay'];
  const one = await build.admitStep(lib, w, state, a, c, perms, 'none', 30);
  const two = await build.admitStep(lib, w, state, a, n, perms, 'none', 31);
  await store.submit(one.text);
  const clash = await store.submit(two.text);
  assert.equal(clash.conflict.kind, 'fork');
  const resolver = await extraDevice(ctx, 'device-r');
  const resolved = await recoverWith(ctx, clash.state, resolver, {
    signer: w.r1,
    n: 4,
  });
  const done = await store.submit(resolved.text);
  assert.equal(done.conflict, null);
  assert.equal(done.state.admin, resolver.deviceId);
  assert.equal(done.orphans.length, 2);
  assert.equal(done.gen, 1);
});

test('recovery keeps the event within its size bound', async () => {
  const ctx = await setup();
  const { lib, w } = ctx;
  const { a } = w.devices;
  let state = (await lib.membership.readStart(w.genesis.text)).state;
  const ids = [];
  for (let i = 0; i < 31; i++) {
    const device = await extraDevice(ctx, `bulk-${i}`);
    device.label = `bulk-${i}`;
    const step = await build.admitStep(
      lib,
      w,
      state,
      a,
      device,
      lib.records.INTERACTIVE_PERMS,
      'full',
      i + 1,
    );
    state = step.state;
    ids.push(device.deviceId);
  }
  assert.equal(state.devices.size, 32);
  const fresh = await extraDevice(ctx, 'device-f');
  const full = recoverWith(ctx, state, fresh, {
    keep: ids.toSorted(),
    signer: w.r1,
  });
  const fullCode = await errorOf(full);
  assert.equal(fullCode, '');
  const everyone = [a.deviceId, ...ids].toSorted();
  const over = recoverWith(ctx, state, fresh, {
    keep: everyone,
    signer: w.r1,
  });
  assert.equal(await errorOf(over), 'recover/limit');
  const one = await recoverWith(ctx, state, fresh, {
    keep: ids.toSorted(),
    signer: w.r1,
  });
  assert.ok(one.text.length <= 4096);
  assert.equal(one.state.devices.size, 32);
});

test('key archive is addressed to the recovery encryption key', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { b } = w.devices;
  const keys = fixture.archiveKeys.map((item) => ({
    ...item,
    key: lib.canonical.unhex(item.key, 32),
  }));
  const opened = await lib.recovery.openKeyArchive(
    fixture.archive,
    w.r2.keys.enc,
    state,
  );
  assert.equal(opened.device, b.deviceId);
  assert.equal(opened.epoch, 2);
  assert.deepEqual(opened.keys, keys);
  const wrong = lib.recovery.openKeyArchive(
    fixture.archive,
    w.r1.keys.enc,
    state,
  );
  assert.equal(await errorOf(wrong), 'archive/open');
  const start = (await lib.membership.readStart(w.genesis.text)).state;
  const early = lib.recovery.openKeyArchive(
    fixture.archive,
    w.r2.keys.enc,
    start,
  );
  assert.equal(await errorOf(early), 'archive/device');
  const after = await recoverWith(ctx, state, w.devices.n);
  const gone = lib.recovery.openKeyArchive(
    fixture.archive,
    w.r2.keys.enc,
    after.state,
  );
  assert.equal(await errorOf(gone), 'archive/device');
});

test('archives are signed, bound to the user and well formed', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { b, a } = w.devices;
  const items = [
    { scope: 'personal', epoch: 0, key: new Uint8Array(32).fill(1) },
    { scope: 'dm:x', epoch: 3, key: new Uint8Array(32).fill(2) },
  ];
  const make = (options = {}) =>
    lib.recovery.createKeyArchive({
      userId: state.userId,
      deviceId: b.deviceId,
      signPrivate: b.keys.signPrivate,
      recoveryEnc: w.r2.keys.enc.publicKey,
      epoch: state.epoch,
      keys: items,
      ...options,
    });
  const text = await make();
  const read = await lib.recovery.openKeyArchive(text, w.r2.keys.enc, state);
  assert.deepEqual(
    read.keys.map((item) => item.scope),
    ['dm:x', 'personal'],
  );
  const open = (input) =>
    lib.recovery.openKeyArchive(input, w.r2.keys.enc, state);
  const edit = (change) => {
    const record = JSON.parse(text);
    change(record);
    return lib.canonical.canonicalText(record);
  };
  const flipped = edit((r) => (r.ct = r.ct.slice(0, -2) + 'AA'));
  assert.equal(await errorOf(open(flipped)), 'archive/signature');
  const moved = edit((r) => (r.epoch += 1));
  assert.equal(await errorOf(open(moved)), 'archive/signature');
  const other = edit((r) => (r.userId = '2'.repeat(64)));
  assert.equal(await errorOf(open(other)), 'archive/user');
  const extra = edit((r) => (r.extra = 1));
  assert.equal(await errorOf(open(extra)), 'archive/fields');
  const impostor = await make({ signPrivate: a.keys.signPrivate });
  assert.equal(await errorOf(open(impostor)), 'archive/signature');
  const duplicate = make({ keys: [items[0], items[0]] });
  assert.equal(await errorOf(duplicate), 'archive/duplicate');
  const scope = make({ keys: [{ ...items[0], scope: 'bad scope' }] });
  assert.equal(await errorOf(scope), 'archive/keys');
  const many = Array.from({ length: 257 }, (_, i) => ({
    scope: 'personal',
    epoch: i,
    key: new Uint8Array(32),
  }));
  assert.equal(await errorOf(make({ keys: many })), 'archive/keys');
  const ids = make({ userId: 'x' });
  assert.equal(await errorOf(ids), 'archive/ids');
  assert.equal(await errorOf(open('{}')), 'archive/fields');
});

test('recovery status reports authority and history separately', async () => {
  const { lib, state, states } = await setup();
  const { recoveryStatus } = lib.recovery;
  const none = recoveryStatus({ ...states[0], recovery: null });
  assert.equal(none.registered, false);
  assert.equal(none.warning, 'no-recovery-credential');
  assert.equal(none.historyUsable, false);
  const authority = recoveryStatus({
    ...state,
    recovery: { ...state.recovery, enc: null },
  });
  assert.equal(authority.authority, true);
  assert.equal(authority.historyKeys, false);
  const keysOnly = recoveryStatus(state);
  assert.equal(keysOnly.historyKeys, true);
  assert.equal(keysOnly.historyUsable, false);
  const noReplicas = recoveryStatus(state, { archives: 1, replicas: 0 });
  assert.equal(noReplicas.historyUsable, false);
  const ready = recoveryStatus(state, { archives: 1, replicas: 2 });
  assert.equal(ready.historyUsable, true);
  assert.equal(ready.warning, null);
});
