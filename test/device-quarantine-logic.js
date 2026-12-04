'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const kit = require('./fixtures/multi-device/revocation-kit.js');

const { seal, contextOf } = kit;

const decode = (bytes) => JSON.parse(new TextDecoder().decode(bytes));

const describe = ({ plaintext }) => {
  const delta = decode(plaintext);
  const flag = delta.data.on?.$lww.value;
  const isDelete = flag === false;
  const isDevice = delta.entity === 'read-marks';
  const kinds = new Map([
    [true, 'delete'],
    [false, isDevice ? 'device-state' : 'put'],
  ]);
  const kind = kinds.get(isDelete);
  return { kind, targets: [delta.target], time: 1 };
};

const rewrite = ({ plaintext, opId }) => {
  const delta = { ...decode(plaintext), id: `p-${opId}` };
  return new TextEncoder().encode(JSON.stringify(delta));
};

const validateInner = ({ plaintext, header }) => {
  const delta = decode(plaintext);
  return delta.id === `p-${header.opId}` ? true : 'delta/id';
};

const validatorOf = (lib) => (input) => {
  if (input.header.type === 'recovery') {
    return lib.recovery.validateRecovery(input, { validateInner });
  }
  return true;
};

const setup = async () => {
  const lib = await kit.load();
  const ctx = await kit.world(lib);
  const { alice } = ctx;
  const quarantine = lib.quarantine.createQuarantine();
  const early = await seal(ctx, 'b', 'n1', 'made while a member');
  const second = await seal(ctx, 'b', 'n2', 'another');
  const before = await alice.state();
  await alice.revoke('b');
  await kit.addKey(ctx, 'a', 1);
  await kit.addKey(ctx, 'c', 1);
  const state = await alice.state();
  const replica = kit.newReplica(lib);
  return { lib, ctx, quarantine, early, second, state, before, replica };
};

const hold = async (world, op, code = 'op/revoked') => {
  const { quarantine } = world;
  return quarantine.addText({ text: op.text, code, source: 'sync' });
};

const optionsOf = (world, extra = {}) => {
  const { lib, ctx, quarantine, state } = world;
  const { alice } = ctx;
  const actor = alice.devices.a;
  return {
    quarantine,
    context: contextOf(ctx, 'a', alice.store),
    describe,
    rewrite,
    validateInner,
    state,
    actor: { deviceId: actor.deviceId, signPrivate: actor.keys.signPrivate },
    keyring: ctx.rings.get('a'),
    ctr: 100,
    confirm: { user: true },
    ...extra,
    lib,
  };
};

test('quarantine keeps sealed candidates apart from replicas', async () => {
  const world = await setup();
  const { lib, quarantine, early, replica } = world;
  const added = await hold(world, early);
  assert.deepEqual(
    [added.status, added.id],
    ['added', `${early.header.deviceId}/${early.opId}`],
  );
  const again = await hold(world, early);
  assert.equal(again.status, 'duplicate');
  const [meta] = quarantine.list();
  assert.equal(meta.provenance.code, 'op/revoked');
  assert.equal(meta.provenance.scope, early.header.scope);
  assert.equal(meta.provenance.deviceId, early.header.deviceId);
  assert.equal(Object.hasOwn(meta, 'text'), false);
  assert.equal(JSON.stringify(meta).includes('made while'), false);
  assert.throws(() => (meta.provenance.deviceId = 'x'), TypeError);
  assert.equal(replica.size, 0);
  assert.equal(quarantine.take(meta.id).includes('made while'), false);
  const forged = JSON.parse(early.text);
  forged.ct = forged.ct.slice(0, -4) + 'AAAA';
  const clash = await quarantine.addText({
    text: lib.canonical.canonicalText(forged),
    code: 'op/revoked',
  });
  assert.equal(clash.status, 'conflict');
  assert.equal(quarantine.counts().conflicts, 1);
  const saved = quarantine.export();
  const copy = lib.quarantine.createQuarantine({ snapshot: saved });
  assert.deepEqual(copy.export(), saved);
  assert.deepEqual(copy.list(), quarantine.list());
  const bad = { ...saved, entries: [{ ...saved.entries[0], id: 'x/y' }] };
  assert.throws(() => lib.quarantine.createQuarantine({ snapshot: bad }), {
    code: 'quarantine/snapshot',
  });
});

test('quarantine is bounded and never evicts held candidates', async () => {
  const world = await setup();
  const { lib, ctx, early, second } = world;
  const small = lib.quarantine.createQuarantine({
    limits: { maxEntries: 2, maxPerDevice: 1, maxBytes: 1 << 20 },
  });
  const one = await small.addText({ text: early.text, code: 'op/revoked' });
  const two = await small.addText({ text: second.text, code: 'op/revoked' });
  assert.deepEqual([one.status, two.status], ['added', 'full']);
  const tiny = lib.quarantine.createQuarantine({ limits: { maxBytes: 100 } });
  const heavy = await tiny.addText({ text: early.text, code: 'op/revoked' });
  assert.equal(heavy.status, 'full');
  const other = await seal(ctx, 'c', 'n9', 'c', {
    state: await ctx.alice.state(),
  });
  const wide = lib.quarantine.createQuarantine({ limits: { maxEntries: 1 } });
  await wide.addText({ text: early.text, code: 'op/revoked' });
  const cut = await wide.addText({ text: other.text, code: 'op/revoked' });
  assert.equal(cut.status, 'full');
  assert.equal(small.counts().held, 1);
  const junk = await small.addText({ text: 'nonsense', code: 'op/revoked' });
  assert.equal(junk.status, 'invalid');
});

const reapply = (world, id, extra) =>
  world.lib.recovery.prepareReapply({ ...optionsOf(world, extra), id });

const verifyNew = (world, text, extra = {}) => {
  const { lib, ctx } = world;
  return lib.operations.openOperation({
    text,
    ...contextOf(ctx, 'c', ctx.alice.store, extra),
    validate: validatorOf(lib),
  });
};

test('inspect shows origin and decrypts only with held keys', async () => {
  const world = await setup();
  const { lib, early, quarantine } = world;
  const { id } = await hold(world, early);
  const view = await lib.recovery.inspectCandidate(optionsOf(world, { id }));
  assert.equal(view.ok, true);
  assert.equal(view.kind, 'put');
  assert.deepEqual(view.targets, ['notes:n1']);
  assert.equal(view.author.deviceId, early.header.deviceId);
  assert.equal(view.author.name, 'b');
  assert.equal(view.origin.source, 'sync');
  assert.equal(view.reason, 'op/revoked');
  assert.deepEqual(view.claimed, { time: 1, trusted: false });
  assert.equal(decode(view.plaintext).id, `p-${early.opId}`);
  const blind = await lib.recovery.inspectCandidate({
    ...optionsOf(world, { id }),
    context: contextOf(world.ctx, 'a', world.ctx.alice.store, {
      keyring: lib.keyring.createKeyring(),
    }),
  });
  assert.deepEqual([blind.ok, blind.code], [false, 'recovery/unavailable']);
  const missing = await lib.recovery.inspectCandidate(
    optionsOf(world, { id: 'nobody/none' }),
  );
  assert.equal(missing.code, 'recovery/unknown');
  assert.equal(quarantine.get(id).status, 'held');
});

test('reapply signs a new operation and keeps the provenance', async () => {
  const world = await setup();
  const { lib, ctx, early, replica, quarantine } = world;
  const { id } = await hold(world, early);
  const made = await reapply(world, id);
  assert.equal(made.ok, true);
  assert.equal(made.duplicate, false);
  const opened = await verifyNew(world, made.text);
  assert.equal(opened.ok, true);
  assert.equal(opened.header.deviceId, ctx.alice.devices.a.deviceId);
  assert.equal(opened.header.type, 'recovery');
  assert.equal(opened.sender.revokedAfter, false);
  const { original, reason, inner } = lib.recovery.unwrapRecovery(opened);
  assert.equal(original.deviceId, early.header.deviceId);
  assert.equal(original.opId, early.opId);
  assert.equal(original.digest, early.digest);
  assert.equal(reason, 'manual-recovery');
  assert.equal(decode(inner).id, `p-${opened.header.opId}`);
  assert.notEqual(opened.header.opId, early.opId);
  assert.equal(opened.header.deviceId === early.header.deviceId, false);
  const revokedSig = await verifyNew(world, early.text);
  assert.equal(revokedSig.code, 'op/revoked');
  replica.merge([decode(inner)], 'recovery');
  assert.equal(replica.size, 1);
  assert.equal(kit.viewOf(replica)['notes:n1'].includes('made while'), true);
  const again = await reapply(world, id);
  assert.deepEqual(
    [again.ok, again.duplicate, again.text],
    [true, true, made.text],
  );
  const done = lib.recovery.completeReapply({ quarantine, id });
  assert.equal(done.status, 'reapplied');
  assert.equal(quarantine.list().length, 0);
  const after = await reapply(world, id);
  assert.deepEqual([after.duplicate, after.text], [true, made.text]);
  replica.merge([decode(inner)], 'recovery');
  assert.equal(replica.size, 1);
  assert.equal(quarantine.take === undefined, false);
  assert.throws(() => quarantine.take(id), { code: 'quarantine/closed' });
});

test('repeated attempts from two devices converge on one record', async () => {
  const world = await setup();
  const { lib, ctx, early } = world;
  const { id } = await hold(world, early);
  const first = await reapply(world, id);
  const other = lib.quarantine.createQuarantine();
  await other.addText({ text: early.text, code: 'op/revoked' });
  const second = await lib.recovery.prepareReapply({
    ...optionsOf(world, { quarantine: other, ctr: 7 }),
    id,
  });
  assert.equal(first.opId, second.opId);
  const one = await verifyNew(world, first.text);
  const two = await verifyNew(world, second.text);
  assert.equal(lib.recovery.unwrapRecovery(one).inner.length > 0, true);
  const replica = kit.newReplica(lib);
  for (const opened of [one, two, one]) {
    const { inner } = lib.recovery.unwrapRecovery(opened);
    replica.merge([decode(inner)], 'recovery');
  }
  assert.equal(replica.size, 1);
  assert.equal(replica.position, 1);
  assert.equal(ctx.alice.devices.a.deviceId, one.header.deviceId);
});

test('reapply is refused when current permissions forbid it', async () => {
  const world = await setup();
  const { ctx, early, quarantine } = world;
  const { alice } = ctx;
  const { id } = await hold(world, early);
  const denied = async (label, extra, code) => {
    const state = await alice.state();
    const actor = alice.devices[label];
    const options = {
      state,
      actor: { deviceId: actor.deviceId, signPrivate: actor.keys.signPrivate },
      keyring: ctx.rings.get(label),
      context: contextOf(ctx, label, alice.store),
      ...extra,
    };
    const result = await reapply(world, id, options);
    assert.deepEqual([result.ok, result.code], [false, code]);
  };
  await denied('c', {}, 'recovery/admin-required');
  await denied('a', { confirm: {} }, 'recovery/unconfirmed');
  await alice.setPerms('a', ['read-personal', 'store-ciphertext']);
  await denied('a', {}, 'recovery/denied');
  assert.equal(quarantine.reapplyOf(id), null);
  assert.equal(quarantine.get(id).status, 'held');
});

test('destructive and device-bound changes are not replayed', async () => {
  const world = await setup();
  const { lib, ctx } = world;
  const { alice } = ctx;
  const stale = world.before;
  const sealDelta = async (name, delta) => {
    const op = await seal(ctx, 'b', 'n3', 'x', { state: stale });
    const text = lib.canonical.utf8(JSON.stringify({ ...op.delta, ...delta }));
    return lib.operations.sealOperation({
      keyring: ctx.rings.get('b'),
      scope: ctx.scope,
      state: stale,
      deviceId: alice.devices.b.deviceId,
      signPrivate: alice.devices.b.keys.signPrivate,
      type: 'delta',
      plaintext: text,
      ctr: 50 + name.length,
      opId: op.opId,
    });
  };
  const removed = await sealDelta('delete', {
    data: { on: { $lww: { value: false, time: 9, replica: 'b' } } },
  });
  const marks = await sealDelta('marks', { entity: 'read-marks' });
  const fine = await seal(ctx, 'b', 'n4', 'plain', { state: stale });
  const ids = [];
  for (const op of [removed, marks, fine]) {
    const added = await hold(world, op);
    ids.push(added.id);
  }
  const options = optionsOf(world);
  const blind = await reapply(world, ids[0]);
  assert.deepEqual([blind.ok, blind.code], [false, 'recovery/destructive']);
  const sure = { user: true, destructive: true };
  const bulk = await lib.recovery.reapplyAll({
    ...options,
    confirm: sure,
    ctr: 200,
  });
  const skipped = bulk.skipped.map((item) => item.code).sort();
  assert.deepEqual(skipped, ['recovery/destructive', 'recovery/device-state']);
  assert.equal(bulk.done.length, 1);
  assert.equal(bulk.done[0].id, ids[2]);
  const explicit = await reapply(world, ids[0], { confirm: sure });
  assert.equal(explicit.ok, true);
  const bound = await reapply(world, ids[1], { confirm: sure });
  assert.deepEqual([bound.ok, bound.code], [false, 'recovery/device-state']);
});

test('a forged recovery record fails validation on every device', async () => {
  const world = await setup();
  const { lib, ctx, early } = world;
  const { id } = await hold(world, early);
  const made = await reapply(world, id);
  const opened = await verifyNew(world, made.text);
  const { original } = lib.recovery.unwrapRecovery(opened);
  const probe = async (change) => {
    const { alice } = ctx;
    const actor = alice.devices.a;
    const sealed = await lib.operations.sealOperation({
      keyring: ctx.rings.get('a'),
      scope: ctx.scope,
      state: await alice.state(),
      deviceId: actor.deviceId,
      signPrivate: actor.keys.signPrivate,
      type: change.type ?? 'recovery',
      plaintext: change.plaintext,
      ctr: change.ctr,
      opId: change.opId,
    });
    return verifyNew(world, sealed.text);
  };
  const inner = rewrite({ plaintext: opened.plaintext, opId: 'x' });
  const body = (value) =>
    lib.canonical.canonical({
      v: 1,
      original: value,
      reason: 'manual-recovery',
      inner: lib.canonical.b64u(inner),
    });
  const own = ctx.alice.devices.a.deviceId;
  const cases = [
    ['opid', { plaintext: body(original), ctr: 301 }, 'recovery/opid'],
    [
      'unrevoked',
      {
        plaintext: body({
          ...original,
          deviceId: ctx.alice.devices.c.deviceId,
        }),
        ctr: 302,
      },
      'recovery/not-revoked',
    ],
    [
      'self',
      { plaintext: body({ ...original, deviceId: own }), ctr: 303 },
      'recovery/self',
    ],
  ];
  assert.throws(
    () => lib.recovery.unwrapRecovery({ ...opened, header: early.header }),
    {
      code: 'recovery/type',
    },
  );
  for (const [name, change, code] of cases) {
    const result = await probe(change);
    assert.equal(result.ok, false, name);
    assert.deepEqual([result.code, result.reason], ['op/invalid', code], name);
  }
});

const directWorld = async () => {
  const lib = await kit.load();
  const alice = await kit.createUser(lib, 'dalice');
  const bob = await kit.createUser(lib, 'dbob');
  for (const label of ['b', 'c']) await alice.admit(label, kit.INTERACTIVE);
  for (const label of ['x', 'y']) await bob.admit(label, kit.INTERACTIVE);
  const pair = lib.ids.conversationIdOf(alice.userId, bob.userId);
  const scope = lib.scopes.directScope(pair);
  const resolve = kit.resolverOf(alice, bob);
  const chains = new Map();
  for (const user of [alice, bob]) {
    const key = await kit.seedOf(lib, 'direct-key-' + user.tag);
    const keyId = await kit.idOf(lib, 'direct-id-' + user.tag);
    chains.set(user.userId, { owner: user.userId, key, keyId });
  }
  const rings = new Map();
  const labels = [
    [alice, ['a', 'b', 'c']],
    [bob, ['a', 'x', 'y']],
  ];
  for (const [user, names] of labels) {
    for (const label of names) {
      const ring = lib.keyring.createKeyring();
      for (const chain of chains.values()) {
        const ref = { scope, epoch: 0, basis: 0, ...chain };
        await ring.add(ref);
      }
      rings.set(user.tag + label, ring);
    }
  }
  return { lib, alice, bob, scope, resolve, rings, chains };
};

const directSeal = async (world, user, label, text, ctr, state) => {
  const { lib, scope, rings } = world;
  const device = user.devices[label];
  const current = state === undefined ? await user.state() : state;
  const delta = {
    id: 'p-x',
    entity: 'notes',
    target: 'notes:d' + ctr,
    data: { text: { $lww: { value: text, time: 1, replica: label } } },
  };
  const opId = await kit.idOf(lib, 'direct-op-' + user.tag + ctr);
  delta.id = `p-${opId}`;
  return lib.operations.sealOperation({
    keyring: rings.get(user.tag + label),
    scope,
    state: current,
    deviceId: device.deviceId,
    signPrivate: device.keys.signPrivate,
    type: 'delta',
    plaintext: lib.canonical.utf8(JSON.stringify(delta)),
    ctr,
    opId,
  });
};

const directOptions = (world, user, label, quarantine, state) => {
  const { lib, resolve, rings } = world;
  const device = user.devices[label];
  const keyring = rings.get(user.tag + label);
  return {
    quarantine,
    context: {
      resolve,
      keyring,
      validate: () => true,
      local: { userId: user.userId, deviceId: device.deviceId },
    },
    describe,
    rewrite,
    validateInner,
    state,
    actor: { deviceId: device.deviceId, signPrivate: device.keys.signPrivate },
    keyring,
    ctr: 500,
    confirm: { user: true },
    lib,
  };
};

test('direct recovery never fabricates the other participant', async () => {
  const world = await directWorld();
  const { lib, alice, bob } = world;
  const mine = await directSeal(world, alice, 'b', 'mine', 1);
  const theirs = await directSeal(world, bob, 'y', 'theirs', 1);
  await alice.revoke('b');
  await bob.revoke('y');
  const ownKey = world.chains.get(alice.userId);
  const peerKey = world.chains.get(bob.userId);
  for (const [user, label, chain] of [
    [alice, 'c', ownKey],
    [bob, 'x', peerKey],
  ]) {
    const ref = { scope: world.scope, epoch: 1, basis: 1, ...chain };
    const key = await kit.seedOf(lib, 'direct-next-' + user.tag);
    const keyId = await kit.idOf(lib, 'direct-next-id-' + user.tag);
    await world.rings.get(user.tag + label).add({ ...ref, key, keyId });
  }
  const stores = new Map();
  const ids = [];
  for (const user of [alice, bob]) {
    const store = lib.quarantine.createQuarantine();
    stores.set(user.tag, store);
    for (const op of [mine, theirs]) {
      const added = await store.addText({ text: op.text, code: 'op/revoked' });
      if (user === alice) ids.push(added.id);
    }
  }
  const [first, second] = ids.map((id) => ({ id }));
  const options = (user, label) =>
    user
      .state()
      .then((state) =>
        directOptions(world, user, label, stores.get(user.tag), state),
      );
  const attempt = async (user, label, id) => {
    const base = await options(user, label);
    return lib.recovery.prepareReapply({ ...base, id });
  };
  const foreign = await attempt(alice, 'c', second.id);
  assert.deepEqual(
    [foreign.ok, foreign.code],
    [false, 'recovery/foreign-author'],
  );
  const impostor = await attempt(alice, 'a', second.id);
  assert.equal(impostor.code, 'recovery/foreign-author');
  const own = await attempt(alice, 'c', first.id);
  assert.equal(own.ok, true);
  const opened = await lib.operations.openOperation({
    text: own.text,
    resolve: world.resolve,
    keyring: world.rings.get('dalicec'),
    local: { userId: alice.userId, deviceId: alice.devices.c.deviceId },
    validate: validatorOf(lib),
  });
  assert.equal(opened.ok, true);
  assert.equal(opened.header.userId, alice.userId);
  assert.equal(opened.header.deviceId, alice.devices.c.deviceId);
  const mineBack = await attempt(bob, 'x', second.id);
  assert.equal(mineBack.ok, true);
  const again = await attempt(bob, 'x', first.id);
  assert.equal(again.code, 'recovery/foreign-author');
});

const gcWorld = async () => {
  const lib = await kit.load();
  const merge = await import('../application/static/personal-merge.js');
  const drafts = await import('../application/static/drafts-merge.js');
  const alice = await kit.createUser(lib, 'gc');
  for (const label of ['b', 'c']) await alice.admit(label, kit.INTERACTIVE);
  const id = (label) => alice.devices[label].deviceId;
  const { b, c } = { b: id('b'), c: id('c') };
  await alice.revoke('b');
  const state = await alice.state();
  const draft = (device, v, seen, text) => ({
    [`d-${device}`]: {
      v,
      at: v,
      text,
      mentions: [],
      reply: '',
      files: [],
      seen,
      cleared: false,
    },
  });
  const items = [
    {
      entity: 'blocked-contacts',
      target: 'blocked-contacts:p1',
      value: { [`b-${b}`]: 1, [`u-${c}`]: { [b]: 1 } },
    },
    {
      entity: 'blocked-contacts',
      target: 'blocked-contacts:p2',
      value: { [`b-${b}`]: 2 },
    },
    {
      entity: 'read-marks',
      target: 'read-marks:r1',
      value: {
        [`w-${b}`]: { t: 10, at: 100 },
        [`w-${c}`]: { t: 20, at: 200 },
      },
    },
    {
      entity: 'read-marks',
      target: 'read-marks:r2',
      value: {
        [`w-${b}`]: { t: 50, at: 100 },
        [`w-${c}`]: { t: 20, at: 200 },
      },
    },
    {
      entity: 'drafts',
      target: 'drafts:d1',
      value: {
        ...draft(b, 1, {}, 'old'),
        ...draft(c, 2, { [b]: 1 }, 'newer'),
      },
    },
    {
      entity: 'drafts',
      target: 'drafts:d2',
      value: { ...draft(b, 1, {}, 'only b'), ...draft(c, 2, {}, 'only c') },
    },
  ];
  return { lib, merge, drafts, alice, state, items, b, c };
};

const applyOps = (items, ops) => {
  const next = items.map((item) => ({ ...item, value: { ...item.value } }));
  for (const op of ops) {
    const item = next.find((one) => one.target === op.target);
    for (const name of Object.keys(op.fields)) delete item.value[name];
  }
  return next;
};

test('revoked device fields retire only when views stay equal', async () => {
  const world = await gcWorld();
  const { lib, merge, drafts, alice, state, items, b } = world;
  const actor = alice.devices.a.deviceId;
  const plan = lib.gc.planRetire({ state, actor, items });
  const retired = plan.ops.map((op) => [op.target, Object.keys(op.fields)]);
  assert.deepEqual(retired, [
    ['blocked-contacts:p1', [`b-${b}`]],
    ['drafts:d1', [`d-${b}`]],
    ['read-marks:r1', [`w-${b}`]],
  ]);
  const reasons = plan.kept.map((k) => [k.target, k.reason]).sort();
  assert.deepEqual(reasons, [
    ['blocked-contacts:p2', 'changes-view'],
    ['drafts:d2', 'changes-view'],
    ['read-marks:r2', 'not-dominated'],
  ]);
  const after = applyOps(items, plan.ops);
  const same = (check) => {
    for (let i = 0; i < items.length; i++) {
      assert.deepEqual(check(items[i].value), check(after[i].value));
    }
  };
  same((value) => merge.isBlockedValue(value));
  same((value) => drafts.resolveDraft(value));
  same((value) => merge.floorOf(value));
  const early = { timestamp: 5, arrived: 50 };
  same((value) => merge.isRead(early, value));
  const late = { timestamp: 5, arrived: 150 };
  same((value) => merge.isRead(late, value));
  const again = lib.gc.planRetire({ state, actor, items: after });
  assert.deepEqual(again.ops, []);
});

test('only the admin plans and validates field retirement', async () => {
  const world = await gcWorld();
  const { lib, alice, state, items, b, c } = world;
  const admin = alice.devices.a.deviceId;
  assert.throws(() => lib.gc.planRetire({ state, actor: c, items }), {
    code: 'gc/admin-only',
  });
  assert.throws(
    () => lib.gc.planRetire({ state, actor: admin, items, mutable: false }),
    { code: 'gc/conflict' },
  );
  const check = (extra) =>
    lib.gc.checkRetire({
      entity: 'read-marks',
      fields: { [`w-${b}`]: null },
      state,
      sender: admin,
      ...extra,
    });
  assert.equal(check({}), true);
  assert.equal(check({ sender: c }), false);
  assert.equal(check({ fields: { [`w-${c}`]: null } }), false);
  assert.equal(check({ fields: { [`w-${b}`]: { at: 1, n: 1 } } }), false);
  assert.equal(check({ entity: 'import-markers' }), false);
  assert.equal(check({ fields: {} }), false);
  assert.equal(lib.gc.isRetireOp({ x: null }), true);
  assert.equal(lib.gc.isRetireOp({ x: 1 }), false);
  const keep = lib.gc.planRetire({
    state,
    actor: admin,
    items: [
      {
        entity: 'read-marks',
        target: 'read-marks:r3',
        value: { [`w-${c}`]: { at: 1, n: 1 } },
      },
    ],
  });
  assert.deepEqual(keep.ops, []);
  assert.deepEqual(keep.kept, []);
});

test('concurrent late operations stay out of normal state', async () => {
  const world = await setup();
  const { lib, ctx, before, quarantine, early } = world;
  const { alice } = ctx;
  const late = await seal(ctx, 'b', 'n8', 'concurrent', { state: before });
  const log = lib.log.createLog();
  const replica = kit.newReplica(lib);
  const context = contextOf(ctx, 'a', alice.store);
  const apply = kit.applyTo(replica);
  const own = await seal(ctx, 'a', 'n9', 'admin note', {
    state: await alice.state(),
  });
  for (const op of [early, late, own]) {
    await lib.log.ingest({ log, text: op.text, context, apply });
  }
  const states = log.export().entries.map((e) => [e.opId, e.status]);
  assert.deepEqual(
    states.sort(),
    [
      [early.opId, 'quarantined'],
      [late.opId, 'quarantined'],
      [own.opId, 'applied'],
    ].sort(),
  );
  assert.deepEqual(Object.keys(kit.viewOf(replica)), ['notes:n9']);
  assert.equal(log.has(late.opId), false);
  for (const item of lib.quarantine.candidatesOf(log.export())) {
    await quarantine.addText(item);
  }
  assert.equal(quarantine.counts().held, 2);
  assert.deepEqual(Object.keys(kit.viewOf(replica)), ['notes:n9']);
  assert.equal(replica.size, 1);
});
