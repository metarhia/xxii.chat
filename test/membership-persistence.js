'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { Crash, createMemoryStore, createLocks } = require('./fakes.js');
const { createOpfsStorage } = require('./fakes.js');
const build = require('./fixtures/multi-device/membership-build.js');

const STATIC = '../application/static/';
const loadOpfs = () => import(STATIC + 'membership-opfs.js');
const loadService = () => import(STATIC + 'identity.js');
const loadUsage = () => import(STATIC + 'storage-usage.js');

const supported = async () => ({ supported: true, suite: 'x', missing: [] });

const codeOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

const withBrowser = async (storage, run) => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value: { storage },
    configurable: true,
    writable: true,
  });
  globalThis.FileSystemFileHandle = function FileSystemFileHandle() {};
  globalThis.FileSystemFileHandle.prototype.createWritable = () => null;
  try {
    return await run();
  } finally {
    delete globalThis.FileSystemFileHandle;
    Object.defineProperty(globalThis, 'navigator', saved);
  }
};

const setup = async () => {
  const lib = await build.addStore(await build.load());
  const chain = await build.chain(lib);
  return { lib, ...chain };
};

const sourceOf = async (storage, locks) => {
  const { createMembershipSource } = await loadOpfs();
  return createMembershipSource({ storage, locks });
};

const serviceOf = async (shared, extra = {}) => {
  const { createIdentityService } = await loadService();
  const { store, locks, storage } = shared;
  const membership = await sourceOf(storage, locks);
  const persist = async () => true;
  const createEnv = () => ({ store, locks, persist, membership });
  return createIdentityService({
    check: supported,
    createEnv,
    ...extra,
  });
};

const sharedOf = () => ({
  store: createMemoryStore(),
  locks: createLocks(),
  storage: createOpfsStorage(),
});

const admitDevice = async (service, lib, target, perms) => {
  const issued = await service.use(async (keys) =>
    service.useMembership(async (store) => {
      const { state } = await store.status();
      const admission = await build.idOf(lib, 'admission-' + target.label);
      const pop = await lib.membership.signAdmitPop(
        target.keys.signPrivate,
        state,
        admission,
        target.deviceId,
      );
      const answerEnc = (challenge, binding) =>
        lib.records.answerEnc(target.keys.encKeys, binding, challenge);
      return lib.membership.createAdmit({
        state,
        issuer: keys.deviceId,
        signPrivate: keys.signPrivate,
        device: target.record,
        perms,
        history: 'full',
        pop,
        answerEnc,
        admission,
      });
    }),
  );
  return service.useMembership((store) =>
    store.submit(issued.text, { local: true }),
  );
};

test('the file backend persists the membership log and metadata', async () => {
  const { lib, w, events } = await setup();
  const files = createMemoryStore();
  const { createFileBackend } = await loadOpfs();
  const first = createFileBackend(files, w.genesis.userId);
  await lib.store.initStore({ backend: first, genesis: w.genesis.text });
  const store = await lib.store.openStore({ backend: first });
  for (const text of events) await store.submit(text);
  const second = createFileBackend(files, w.genesis.userId);
  const reopened = await lib.store.openStore({ backend: second });
  const before = await store.status();
  const after = await reopened.status();
  assert.equal(after.head, before.head);
  assert.equal(after.count, events.length);
  const names = [...files.state.files.keys()].sort();
  const prefix = w.genesis.userId + '/';
  assert.deepEqual(
    names,
    ['genesis', 'log', 'meta'].map((name) => prefix + name),
  );
  assert.equal(await second.swap('log', 'other', 'x'), false);
});

test('a crash during append or meta leaves a consistent store', async () => {
  const { lib, w, events } = await setup();
  const { createFileBackend } = await loadOpfs();
  for (let at = 0; at < 2; at++) {
    for (const isTearing of [false, true]) {
      const files = createMemoryStore();
      const backend = createFileBackend(files, w.genesis.userId);
      await lib.store.initStore({ backend, genesis: w.genesis.text });
      const store = await lib.store.openStore({ backend });
      await store.submit(events[0]);
      files.arm(at, isTearing && at === 0);
      const result = await codeOf(store.submit(events[1]));
      files.disarm();
      assert.equal(result, 'crash');
      const reopened = createFileBackend(files, w.genesis.userId);
      const code = await codeOf(lib.store.openStore({ backend: reopened }));
      if (code !== '') {
        assert.equal(isTearing && at === 0, true);
        assert.equal(code, 'store/torn-log');
        continue;
      }
      const again = await lib.store.openStore({ backend: reopened });
      const status = await again.status();
      assert.ok(status.count === 1 || status.count === 2);
      const done = await again.submit(events[1]);
      assert.ok(['accepted', 'duplicate'].includes(done.status));
      assert.equal((await again.status()).count, 2);
    }
  }
  assert.ok(Crash);
});

test('the membership lock is exclusive per user and shared', async () => {
  const { lib, w, events } = await setup();
  const locks = createLocks();
  const storage = createOpfsStorage();
  await withBrowser(storage, async () => {
    const source = await sourceOf(storage, locks);
    const { userId } = w.genesis;
    const one = source(userId);
    const two = source(userId);
    await lib.store.initStore({
      backend: one.backend,
      genesis: w.genesis.text,
    });
    const a = await lib.store.openStore(one);
    const b = await lib.store.openStore(two);
    const results = await Promise.all(events.map((text) => a.submit(text)));
    assert.ok(results.every((item) => item.status === 'accepted'));
    const [ours, theirs] = await Promise.all([a.status(), b.status()]);
    assert.equal(ours.head, theirs.head);
    assert.equal(locks.maxHeld, 1);
    const names = new Set(locks.requests.map((item) => item.name));
    assert.deepEqual([...names], ['xxii:membership:' + userId]);
    assert.ok(locks.requests.every((item) => item.mode === 'exclusive'));
    const bad = codeOf(Promise.resolve().then(() => source('../x')));
    assert.equal(await bad, 'membership/user');
  });
});

test('the file backend needs locks and the OPFS directory', async () => {
  const { createMembershipSource } = await loadOpfs();
  const storage = createOpfsStorage();
  assert.throws(() => createMembershipSource({ storage, locks: {} }), {
    code: 'identity/unavailable',
  });
});

test('the worker mounts the membership of its genesis at startup', async () => {
  const storage = createOpfsStorage();
  await withBrowser(storage, async () => {
    const shared = { ...sharedOf(), storage };
    const service = await serviceOf(shared);
    const summary = await service.api.membership();
    const identity = await service.api.identity();
    assert.equal(summary.state, 'ready');
    assert.equal(summary.userId, identity.userId);
    assert.equal(summary.head, identity.userId);
    assert.equal(summary.admin, identity.deviceId);
    assert.equal(summary.devices.length, 1);
    assert.equal(summary.devices[0].deviceId, identity.deviceId);
    assert.equal(summary.devices[0].preset, 'interactive');
    assert.equal(summary.devices[0].admin, true);
    assert.equal(summary.conflict, null);
    assert.equal(summary.mutable, true);
    assert.deepEqual(summary.revoked, []);
    assert.deepEqual([...storage.root.entries.keys()].sort(), ['membership']);
    const directory = storage.root.entries.get('membership');
    assert.deepEqual([...directory.entries.keys()], [identity.userId]);
  });
});

test('membership survives a restart and sees later admissions', async () => {
  const lib = await build.addStore(await build.load());
  const storage = createOpfsStorage();
  await withBrowser(storage, async () => {
    const shared = { ...sharedOf(), storage };
    const first = await serviceOf(shared);
    const device = await build.deviceOf(lib, 'device-b', 'Phone', 'mobile');
    const perms = lib.records.INTERACTIVE_PERMS;
    const done = await admitDevice(first, lib, device, perms);
    assert.equal(done.status, 'accepted');
    const second = await serviceOf(shared);
    const summary = await second.api.membership();
    assert.equal(summary.state, 'ready');
    assert.equal(summary.seq, 1);
    assert.equal(summary.count, 1);
    assert.equal(summary.devices.length, 2);
    const found = summary.devices.find((item) => item.name === 'Phone');
    assert.equal(found.deviceId, device.deviceId);
    assert.equal(found.admin, false);
    assert.equal(found.history, 'full');
    const stale = await first.api.membership();
    assert.equal(stale.head, summary.head);
    assert.equal(JSON.stringify(summary).includes('pkcs8'), false);
  });
});

test('reset mounts the new user and keeps the old membership', async () => {
  const lib = await build.addStore(await build.load());
  const storage = createOpfsStorage();
  await withBrowser(storage, async () => {
    const shared = { ...sharedOf(), storage };
    const service = await serviceOf(shared);
    const old = await service.api.identity();
    const device = await build.deviceOf(lib, 'device-b', 'Phone', 'mobile');
    await admitDevice(service, lib, device, ['relay']);
    await service.api.reset({ confirm: 'reset-identity' });
    const fresh = await service.api.identity();
    assert.notEqual(fresh.userId, old.userId);
    const summary = await service.api.membership();
    assert.equal(summary.userId, fresh.userId);
    assert.equal(summary.devices.length, 1);
    const directory = storage.root.entries.get('membership');
    const users = [...directory.entries.keys()].sort();
    assert.deepEqual(users, [old.userId, fresh.userId].sort());
    const log = directory.entries.get(old.userId).entries.get('log');
    assert.ok(log.length > 0);
  });
});

test('membership failure keeps identity and reports the reason', async () => {
  const storage = createOpfsStorage();
  await withBrowser(storage, async () => {
    const shared = { ...sharedOf(), storage };
    const failing = () => {
      const error = new Error('membership/user');
      error.code = 'membership/user';
      throw error;
    };
    const service = await serviceOf(shared, { createMembership: failing });
    assert.equal((await service.api.ready()).state, 'ready');
    const summary = await service.api.membership();
    assert.deepEqual(summary, { state: 'error', code: 'membership/user' });
    await assert.rejects(
      service.useMembership(() => 1),
      { message: 'membership/user' },
    );
    assert.ok(await service.api.identity());
  });
});

test('a worker without a membership source reports it off', async () => {
  const { createIdentityService } = await loadService();
  const store = createMemoryStore();
  const locks = createLocks();
  const service = createIdentityService({
    check: supported,
    createEnv: () => ({ store, locks }),
  });
  assert.equal((await service.api.ready()).state, 'ready');
  const summary = await service.api.membership();
  assert.equal(summary.state, 'error');
  assert.equal(summary.code, 'membership/unavailable');
});

test('the disabled gate has no membership', async () => {
  const { createIdentityService } = await loadService();
  const service = createIdentityService({});
  assert.deepEqual(await service.api.membership(), {
    state: 'off',
    code: '',
  });
});

test('membership data stays outside generic storage usage', async () => {
  const storage = createOpfsStorage();
  await withBrowser(storage, async () => {
    const shared = { ...sharedOf(), storage };
    const service = await serviceOf(shared);
    await service.api.ready();
    const { estimate } = await loadUsage();
    const sizes = await estimate({
      estimate: async () => ({ usage: 20, quota: 128 }),
      getDirectory: assert.fail,
    });
    assert.deepEqual(sizes, { usage: 20, quota: 128 });
    assert.ok(storage.root.entries.has('membership'));
  });
});
