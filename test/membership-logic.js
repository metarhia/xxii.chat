'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/membership-build.js');
const fixture = require('./fixtures/multi-device/membership-chain.json');

const errorOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code;
  }
  return '';
};

const setup = async () => {
  const lib = await build.load();
  const chain = await build.chain(lib);
  return { lib, ...chain };
};

const tamper = (lib, text, change) => {
  const record = JSON.parse(text);
  change(record);
  return lib.canonical.canonicalText(record);
};

const stateAt = async (lib, chain, count) => {
  const events = chain.events.slice(0, count);
  const replay = await lib.membership.replay(chain.w.genesis.text, events);
  return replay.state;
};

test('checked-in chain replays to the recorded state', async () => {
  const { lib } = await setup();
  const replay = await lib.membership.replay(fixture.genesis, fixture.events);
  assert.equal(replay.userId, fixture.userId);
  assert.deepEqual(replay.ids, fixture.eventIds);
  const summary = lib.membership.stateSummary(replay.state);
  assert.deepEqual(summary, fixture.final);
});

test('chain rebuilt from fixed seeds is byte identical', async () => {
  const { events, w } = await setup();
  assert.equal(w.genesis.text, fixture.genesis);
  assert.deepEqual(events, fixture.events);
});

test('state derives admin, devices, permissions and epochs', async () => {
  const { lib, state, w } = await setup();
  const { b, a, c } = w.devices;
  assert.equal(state.admin, b.deviceId);
  assert.deepEqual(
    [...state.devices.keys()].sort(),
    [a.deviceId, b.deviceId].sort(),
  );
  assert.ok(state.revoked.has(c.deviceId));
  assert.equal(state.epoch, 2);
  assert.equal(state.recoverySerial, 1);
  assert.equal(state.recovery.serial, 1);
  assert.equal(
    state.recovery.sign,
    lib.canonical.b64u(w.r2.keys.sign.publicKey),
  );
  assert.ok(!state.devices.get(b.deviceId).perms.includes('read-direct'));
  assert.equal(state.devices.get(b.deviceId).admission.length, 22);
  assert.equal(state.usedTransfers.size, 1);
  assert.equal(state.usedAdmissions.size, 2);
});

test('derived states are independent snapshots', async () => {
  const { lib, w, events, states } = await setup();
  const first = await stateAt(lib, { w, events }, 1);
  assert.equal(first.devices.size, 2);
  assert.equal(states[0].devices.size, 2);
  assert.equal(states[1].devices.size, 3);
  assert.equal(first.seq, 1);
});

test('events are bounded and strictly shaped', async () => {
  const { lib, events, w } = await setup();
  const state = await stateAt(lib, { w, events }, 1);
  const base = JSON.parse(events[1]);
  const mutations = {
    'event/fields': (r) => (r.extra = 1),
    'event/version': (r) => (r.v = 2),
    'event/user': (r) => (r.userId = 'x'),
    'event/action': (r) => (r.action = 'promote'),
    'event/payload': (r) => (r.payload.extra = 1),
    'event/issuer': (r) => (r.issuer = 'recovery'),
    'event/number': (r) => (r.seq = 'x'),
    'event/signature': (r) => (r.sig = 'AA'),
  };
  for (const [code, change] of Object.entries(mutations)) {
    const record = structuredClone(base);
    change(record);
    const result = lib.membership.applyEvent(
      state,
      lib.canonical.canonicalText(record),
    );
    assert.equal(await errorOf(result), code, code);
  }
  const padded = tamper(
    lib,
    events[1],
    (r) => (r.payload.perms = new Array(40).fill('x')),
  );
  const code = await errorOf(lib.membership.applyEvent(state, padded));
  assert.equal(code, 'admit/perms');
  const huge = ' '.repeat(5000) + events[1];
  assert.equal(
    await errorOf(lib.membership.applyEvent(state, huge)),
    'canonical/oversize',
  );
  const spaced = events[1].replace('{', '{ ');
  assert.equal(
    await errorOf(lib.membership.applyEvent(state, spaced)),
    'canonical/not-canonical',
  );
});

test('tampered payload or position fails closed', async () => {
  const { lib, events, w } = await setup();
  const state = await stateAt(lib, { w, events }, 2);
  const text = events[2];
  const flipped = tamper(
    lib,
    text,
    (r) => (r.payload.perms = ['store-ciphertext']),
  );
  const bad = lib.membership.applyEvent(state, flipped);
  assert.equal(await errorOf(bad), 'event/signature');
  const moved = tamper(lib, text, (r) => (r.time += 1));
  assert.equal(
    await errorOf(lib.membership.applyEvent(state, moved)),
    'event/signature',
  );
  const early = await stateAt(lib, { w, events }, 1);
  assert.equal(
    await errorOf(lib.membership.applyEvent(early, text)),
    'event/prev',
  );
  const late = await stateAt(lib, { w, events }, 3);
  assert.equal(
    await errorOf(lib.membership.applyEvent(late, text)),
    'event/prev',
  );
});

test('a gap, reorder or foreign user is rejected by replay', async () => {
  const { lib, events, w } = await setup();
  const gap = events.slice(0, 1).concat(events.slice(2));
  const gapCode = await errorOf(lib.membership.replay(w.genesis.text, gap));
  assert.equal(gapCode, 'event/prev');
  const swapped = [events[1], events[0]];
  const swapCode = await errorOf(
    lib.membership.replay(w.genesis.text, swapped),
  );
  assert.equal(swapCode, 'event/prev');
  const other = await build.world(lib).then(async (world) => {
    const b = world.devices.b;
    const record = await lib.records.createGenesis({
      device: b.body,
      signPrivate: b.keys.signPrivate,
      recovery: null,
      created: build.created,
      nonce: new Uint8Array(16),
    });
    return record.text;
  });
  const foreign = await errorOf(lib.membership.replay(other, events));
  assert.equal(foreign, 'event/user');
});

test('only the current admin issues events', async () => {
  const { lib, events, w } = await setup();
  const { a, b, c } = w.devices;
  const state = await stateAt(lib, { w, events }, 5);
  assert.equal(state.admin, b.deviceId);
  const asOld = lib.membership.createRevoke({
    state,
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
    device: c.deviceId,
    reason: 'lost',
  });
  assert.equal(await errorOf(asOld), 'event/issuer');
  const forged = lib.membership.createRevoke({
    state,
    issuer: b.deviceId,
    signPrivate: a.keys.signPrivate,
    device: c.deviceId,
    reason: 'lost',
  });
  assert.equal(await errorOf(forged), 'event/signature');
  const early = await stateAt(lib, { w, events }, 2);
  const asMember = lib.membership.createPermissions({
    state: early,
    issuer: b.deviceId,
    signPrivate: b.keys.signPrivate,
    device: c.deviceId,
    perms: ['relay', 'send-message'],
  });
  assert.equal(await errorOf(asMember), 'event/issuer');
});

test('admission needs possession proofs and cannot be replayed', async () => {
  const { lib, events, w } = await setup();
  const { a, c, n } = w.devices;
  const state = await stateAt(lib, { w, events }, 1);
  const { membership } = lib;
  const admission = await build.idOf(lib, 'admission-x');
  const answerFor = (device) => (challenge, binding) =>
    lib.records.answerEnc(device.keys.encKeys, binding, challenge);
  const popOf = (device, at, id) =>
    membership.signAdmitPop(device.keys.signPrivate, at, id, device.deviceId);
  const issue = async (options) =>
    membership.createAdmit({
      state,
      issuer: a.deviceId,
      signPrivate: a.keys.signPrivate,
      device: c.record,
      perms: ['relay'],
      history: 'none',
      admission,
      pop: await popOf(c, state, admission),
      answerEnc: answerFor(c),
      ...options,
    });
  const good = await issue({});
  assert.equal(good.state.devices.size, 3);
  assert.equal(
    await errorOf(issue({ answerEnc: undefined })),
    'admit/enc-possession',
  );
  assert.equal(
    await errorOf(issue({ answerEnc: answerFor(n) })),
    'descriptor/enc-possession',
  );
  const wrongPop = await popOf(n, state, admission);
  assert.equal(await errorOf(issue({ pop: wrongPop })), 'admit/pop');
  const otherId = await build.idOf(lib, 'admission-y');
  const movedPop = await popOf(c, state, otherId);
  assert.equal(await errorOf(issue({ pop: movedPop })), 'admit/pop');
  const stale = await stateAt(lib, { w, events }, 0);
  const atZero = await popOf(c, stale, admission);
  assert.equal(await errorOf(issue({ pop: atZero })), 'admit/pop');
  const replayed = await good.state;
  const again = membership.createAdmit({
    state: replayed,
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
    device: n.record,
    perms: ['relay'],
    history: 'none',
    admission,
    pop: await popOf(n, replayed, admission),
    answerEnc: answerFor(n),
  });
  assert.equal(await errorOf(again), 'admit/replayed');
  const known = membership.createAdmit({
    state: replayed,
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
    device: c.record,
    perms: ['relay'],
    history: 'none',
    admission: otherId,
    pop: await popOf(c, replayed, otherId),
    answerEnc: answerFor(c),
  });
  assert.equal(await errorOf(known), 'admit/known-device');
});

test('a removed device cannot be re-admitted with its old grant', async () => {
  const { lib, w, state, events } = await setup();
  const { b, c } = w.devices;
  const admission = await build.idOf(lib, 'admission-' + c.label);
  assert.ok(state.usedAdmissions.has(admission));
  assert.ok(state.revoked.has(c.deviceId));
  const text = events[1];
  const code = await errorOf(lib.membership.applyEvent(state, text));
  assert.equal(code, 'event/prev');
  const popFresh = await lib.membership.signAdmitPop(
    c.keys.signPrivate,
    state,
    admission,
    c.deviceId,
  );
  const result = lib.membership.createAdmit({
    state,
    issuer: b.deviceId,
    signPrivate: b.keys.signPrivate,
    device: c.record,
    perms: ['relay'],
    history: 'none',
    admission,
    pop: popFresh,
    answerEnc: (challenge, binding) =>
      lib.records.answerEnc(c.keys.encKeys, binding, challenge),
  });
  assert.equal(await errorOf(result), 'admit/replayed');
});

test('revocation and permission rules', async () => {
  const { lib, events, w } = await setup();
  const { a, b, c } = w.devices;
  const { membership } = lib;
  const at = await stateAt(lib, { w, events }, 2);
  const common = {
    state: at,
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
  };
  const adminRevoke = membership.createRevoke({
    ...common,
    device: a.deviceId,
    reason: 'lost',
  });
  assert.equal(await errorOf(adminRevoke), 'revoke/admin');
  const unknown = membership.createRevoke({
    ...common,
    device: w.devices.n.deviceId,
    reason: 'lost',
  });
  assert.equal(await errorOf(unknown), 'revoke/unknown');
  const badEpoch = membership.createEvent({
    ...common,
    action: 'revoke',
    payload: { device: c.deviceId, epoch: 5, reason: 'lost' },
  });
  assert.equal(await errorOf(badEpoch), 'revoke/epoch');
  const same = membership.createPermissions({
    ...common,
    device: b.deviceId,
    perms: lib.records.INTERACTIVE_PERMS,
  });
  assert.equal(await errorOf(same), 'permissions/unchanged');
  const missingEpoch = membership.createEvent({
    ...common,
    action: 'permissions',
    payload: { device: b.deviceId, perms: ['relay'] },
  });
  assert.equal(await errorOf(missingEpoch), 'permissions/epoch');
  const spurious = membership.createEvent({
    ...common,
    action: 'permissions',
    payload: { device: c.deviceId, perms: ['relay', 'send-message'], epoch: 1 },
  });
  assert.equal(await errorOf(spurious), 'permissions/epoch');
  const reduced = await membership.createPermissions({
    ...common,
    device: b.deviceId,
    perms: ['relay'],
  });
  assert.equal(reduced.state.epoch, at.epoch + 1);
});

test('the last device and the admin cannot be revoked', async () => {
  const { lib, events, w } = await setup();
  const { a, b } = w.devices;
  const solo = await stateAt(lib, { w, events }, 0);
  const result = lib.membership.createRevoke({
    state: solo,
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
    device: a.deviceId,
    reason: 'lost',
  });
  assert.equal(await errorOf(result), 'revoke/admin');
  const pair = await stateAt(lib, { w, events }, 1);
  const self = lib.membership.createRevoke({
    state: pair,
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
    device: a.deviceId,
    reason: 'retired',
  });
  assert.equal(await errorOf(self), 'revoke/admin');
  assert.ok(b.deviceId);
});

test('transfer needs target acceptance bound to the position', async () => {
  const { lib, events, w } = await setup();
  const { a, b, c } = w.devices;
  const { membership } = lib;
  const state = await stateAt(lib, { w, events }, 2);
  const transfer = await build.idOf(lib, 'transfer-test');
  const offer = membership.offerTransfer(state, b.deviceId, transfer);
  const accept = await membership.signAccept(b.keys.signPrivate, offer);
  const base = {
    state,
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
    transfer,
  };
  const ok = await membership.createTransfer({
    ...base,
    to: b.deviceId,
    accept,
  });
  assert.equal(ok.state.admin, b.deviceId);
  assert.ok(ok.state.usedTransfers.has(transfer));
  const forged = await membership.signAccept(a.keys.signPrivate, offer);
  const code = await errorOf(
    membership.createTransfer({ ...base, to: b.deviceId, accept: forged }),
  );
  assert.equal(code, 'transfer/pop');
  const otherTarget = await errorOf(
    membership.createTransfer({ ...base, to: c.deviceId, accept }),
  );
  assert.equal(otherTarget, 'transfer/pop');
  const self = await errorOf(
    membership.createTransfer({ ...base, to: a.deviceId, accept }),
  );
  assert.equal(self, 'transfer/self');
  const moved = await membership.createPermissions({
    state,
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
    device: c.deviceId,
    perms: ['relay', 'send-message'],
  });
  const stale = membership.createTransfer({
    ...base,
    state: moved.state,
    to: b.deviceId,
    accept,
  });
  assert.equal(await errorOf(stale), 'transfer/pop');
  const checked = await errorOf(
    Promise.resolve().then(() =>
      membership.checkOffer(moved.state, offer, b.deviceId),
    ),
  );
  assert.equal(checked, 'transfer/position');
});

test('recovery registration and rotation follow serials', async () => {
  const { lib, events, w } = await setup();
  const { a } = w.devices;
  const { membership, keys } = lib;
  const state = await stateAt(lib, { w, events }, 1);
  assert.equal(state.recovery.serial, 0);
  const badSerial = membership.createEvent({
    state,
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
    action: 'rotate-recovery',
    payload: { recovery: keys.payloadOf(w.r2.keys), serial: 5 },
  });
  assert.equal(await errorOf(badSerial), 'rotate/serial');
  const cleared = await membership.createRotateRecovery({
    state,
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
    recovery: null,
  });
  assert.equal(cleared.state.recovery, null);
  assert.equal(cleared.state.recoverySerial, 1);
  const again = await membership.createRotateRecovery({
    state: cleared.state,
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
    recovery: keys.payloadOf(w.r2.keys, false),
  });
  assert.equal(again.state.recovery.serial, 2);
  assert.equal(again.state.recovery.enc, null);
});

test('checkpoint payload is validated', async () => {
  const { lib, events, w } = await setup();
  const { a } = w.devices;
  const state = await stateAt(lib, { w, events }, 1);
  const base = {
    state,
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
    action: 'checkpoint',
  };
  const root = '11'.repeat(32);
  const ok = { scope: 'personal', epoch: 0, count: 1, root };
  const good = await lib.membership.createEvent({ ...base, payload: ok });
  assert.equal(good.state.seq, 2);
  const cases = {
    'checkpoint/scope': { ...ok, scope: 'bad scope' },
    'checkpoint/root': { ...ok, root: 'zz' },
    'checkpoint/epoch': { ...ok, epoch: 9 },
  };
  for (const [code, payload] of Object.entries(cases)) {
    const result = lib.membership.createEvent({ ...base, payload });
    assert.equal(await errorOf(result), code);
  }
});

test('permission presets and capability checks', async () => {
  const { lib, state, w } = await setup();
  const { permissions } = lib;
  const { a, b } = w.devices;
  assert.deepEqual(permissions.presetPerms('storage'), ['store-ciphertext']);
  assert.deepEqual(permissions.presetPerms('relay'), ['relay']);
  assert.deepEqual(permissions.presetPerms('administrator'), []);
  assert.deepEqual(
    permissions.presetPerms('interactive'),
    lib.records.INTERACTIVE_PERMS,
  );
  assert.equal(permissions.presetOf(['relay']), 'relay');
  assert.equal(permissions.presetOf(['relay', 'send-message']), 'custom');
  assert.throws(() => permissions.presetPerms('personal-server'), {
    code: 'perms/preset',
  });
  assert.throws(() => permissions.presetPerms('root'), {
    code: 'perms/preset',
  });
  assert.throws(() => permissions.normalizePerms(['nope']), {
    code: 'perms/unknown',
  });
  const personal = { class: 'personal', userId: state.userId };
  const foreign = { class: 'personal', userId: '0'.repeat(64) };
  assert.ok(permissions.can(state, a.deviceId, 'read-personal', personal));
  assert.ok(!permissions.can(state, a.deviceId, 'read-personal', foreign));
  assert.ok(!permissions.can(state, 'f'.repeat(64), 'relay'));
  assert.ok(!permissions.can(state, a.deviceId, 'bogus'));
  assert.ok(!permissions.can(state, a.deviceId, 'read-direct', personal));
  const others = '1'.repeat(64);
  const pair =
    state.userId < others
      ? `${state.userId}_${others}`
      : `${others}_${state.userId}`;
  const stranger = `${'1'.repeat(64)}_${'2'.repeat(64)}`;
  const direct = { class: 'direct', conversation: pair };
  assert.ok(permissions.can(state, a.deviceId, 'send-message', direct));
  assert.ok(
    !permissions.can(state, a.deviceId, 'send-message', {
      class: 'direct',
      conversation: stranger,
    }),
  );
  assert.ok(!permissions.can(state, b.deviceId, 'read-direct', direct));
  assert.ok(permissions.isAdmin(state, b.deviceId));
  assert.ok(!permissions.isAdmin(state, a.deviceId));
  assert.ok(permissions.canAdminister(state, b.deviceId));
  assert.ok(!permissions.canAdminister(state, b.deviceId, false));
  assert.throws(
    () =>
      permissions.assertCan(state, a.deviceId, 'relay', undefined) ||
      permissions.assertCan(state, 'f'.repeat(64), 'relay'),
    { code: 'permission/denied' },
  );
});

test('storage and relay devices never imply plaintext access', async () => {
  const { lib, events, w } = await setup();
  const { permissions } = lib;
  const { a, c } = w.devices;
  const state = await stateAt(lib, { w, events }, 3);
  const caps = permissions.capabilitiesOf(state, c.deviceId);
  assert.equal(caps.preset, 'relay');
  assert.equal(caps.plaintext, false);
  assert.equal(caps.admin, false);
  const personal = { class: 'personal', userId: state.userId };
  const keyed = permissions.mayDecrypt(state, c.deviceId, personal, true);
  assert.equal(keyed, false);
  assert.equal(permissions.mayReceiveKeys(state, c.deviceId, personal), false);
  assert.equal(permissions.can(state, c.deviceId, 'store-ciphertext'), false);
  assert.equal(permissions.can(state, c.deviceId, 'relay'), true);
  assert.equal(
    permissions.mayDecrypt(state, a.deviceId, personal, false),
    false,
  );
  assert.equal(permissions.mayDecrypt(state, a.deviceId, personal, true), true);
  assert.equal(permissions.capabilitiesOf(state, a.deviceId).admin, true);
  assert.equal(permissions.capabilitiesOf(state, 'f'.repeat(64)).active, false);
  const storage = await stateAt(lib, { w, events }, 2);
  const store = permissions.capabilitiesOf(storage, c.deviceId);
  assert.equal(store.preset, 'storage');
  assert.equal(permissions.can(storage, c.deviceId, 'store-ciphertext'), true);
  assert.equal(
    permissions.mayReceiveKeys(storage, c.deviceId, personal),
    false,
  );
});

test('recovery keys derive deterministically from one secret', async () => {
  const { lib, w } = await setup();
  const { keys, canonical } = lib;
  const again = await keys.deriveKeys(w.r1.secret);
  const first = w.r1.keys;
  assert.deepEqual(again.sign.publicKey, first.sign.publicKey);
  assert.deepEqual(again.enc.publicKey, first.enc.publicKey);
  assert.notDeepEqual(first.sign.publicKey, first.enc.publicKey);
  assert.notDeepEqual(first.sign.publicKey, w.r2.keys.sign.publicKey);
  const registration = keys.registrationOf(first);
  assert.deepEqual(registration.sign, first.sign.publicKey);
  const payload = keys.payloadOf(first, false);
  assert.equal(payload.enc, null);
  assert.equal(payload.sign, canonical.b64u(first.sign.publicKey));
  assert.equal(w.genesis.record.recovery.sign, payload.sign);
  await assert.rejects(keys.deriveKeys(new Uint8Array(31)), {
    code: 'recovery/secret',
  });
  const fresh = await keys.createCredential();
  assert.equal(fresh.secret.length, 32);
});
