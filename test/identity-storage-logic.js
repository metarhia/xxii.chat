'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { Crash, createMemoryStore, createLocks } = require('./fakes.js');
const { createOpfsStorage } = require('./fakes.js');

const loadStorage = () => import('../application/static/identity-storage.js');
const loadRecords = () => import('../application/static/identity-records.js');
const loadKeys = () => import('../application/static/device-keys.js');

const textOf = (bytes) => Buffer.from(bytes).toString('utf8');
const bytesOf = (text) => new Uint8Array(Buffer.from(text, 'utf8'));

const createEnv = (options = {}) => {
  const store = options.store ?? createMemoryStore();
  const locks = options.locks ?? createLocks();
  const persist = options.persist ?? (async () => true);
  return { store, locks, persist, ...options.extra };
};

const codeOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

const snapshot = (store) =>
  JSON.stringify(
    [...store.state.files].map(([name, bytes]) => [name, textOf(bytes)]),
  );

const genesisFor = async (opened) => {
  const records = await loadRecords();
  const { keys } = opened;
  const device = await records.describeDevice({
    signPublic: keys.signPublic,
    encPublic: keys.encPublic,
    name: 'Laptop',
    kind: 'desktop',
  });
  return records.createGenesis({ device, signPrivate: keys.signPrivate });
};

const committed = async (env) => {
  const { openIdentity, saveGenesis } = await loadStorage();
  const opened = await openIdentity(env);
  const genesis = await genesisFor(opened);
  await saveGenesis(env, genesis.text);
  return { opened, genesis };
};

const crashed = async (run) => {
  try {
    await run();
  } catch (error) {
    const isCrash = error instanceof Crash || error.cause instanceof Crash;
    if (!isCrash) throw error;
    return true;
  }
  return false;
};

test('a fresh store initializes once and reload keeps the keys', async () => {
  const { openIdentity, SLOT_FILES, COMMIT_FILE } = await loadStorage();
  const env = createEnv();
  const first = await openIdentity(env);
  assert.equal(first.isNew, true);
  assert.equal(first.persisted, 'granted');
  assert.equal(first.genesisText, null);
  assert.equal(first.keys.signPrivate.extractable, false);
  assert.equal(first.keys.encPrivate.extractable, false);
  assert.ok(env.store.state.files.has(SLOT_FILES.a));
  assert.ok(!env.store.state.files.has(SLOT_FILES.b));
  assert.ok(env.store.state.files.has(COMMIT_FILE));
  const again = await openIdentity(env);
  assert.equal(again.isNew, false);
  assert.equal(again.keys.deviceId, first.keys.deviceId);
  assert.deepEqual(again.keys.signPublic, first.keys.signPublic);
  assert.equal(again.seq, 1);
});

test('concurrent initializations make one identity', async () => {
  const { openIdentity } = await loadStorage();
  const env = createEnv();
  const results = await Promise.all([
    openIdentity(env),
    openIdentity(env),
    openIdentity(env),
  ]);
  const ids = new Set(results.map((item) => item.keys.deviceId));
  assert.equal(ids.size, 1);
  assert.equal(results.filter((item) => item.isNew).length, 1);
  assert.equal(env.locks.maxHeld, 1);
  assert.ok(env.locks.requests.every((item) => item.name === 'xxii:identity'));
});

test('without Web Locks or storage nothing is created', async () => {
  const { openIdentity, saveGenesis, resetIdentity } = await loadStorage();
  const store = createMemoryStore();
  const noLocks = { store, persist: async () => true };
  assert.equal(await codeOf(openIdentity(noLocks)), 'identity/unavailable');
  assert.equal(
    await codeOf(saveGenesis(noLocks, '{}')),
    'identity/unavailable',
  );
  assert.equal(await codeOf(resetIdentity(noLocks)), 'identity/unavailable');
  const noStore = { locks: createLocks() };
  assert.equal(await codeOf(openIdentity(noStore)), 'identity/unavailable');
  assert.equal(store.state.files.size, 0);
});

test('persistence result is recorded and denial is not an error', async () => {
  const { openIdentity } = await loadStorage();
  const denied = await openIdentity(createEnv({ persist: async () => false }));
  assert.equal(denied.persisted, 'denied');
  const failing = createEnv({
    persist: async () => {
      throw new Error('blocked');
    },
  });
  assert.equal((await openIdentity(failing)).persisted, 'error');
  const none = createEnv({ extra: { persist: undefined } });
  assert.equal((await openIdentity(none)).persisted, 'unsupported');
  const env = createEnv({ persist: async () => true });
  await openIdentity(env);
  env.persist = async () => false;
  assert.equal((await openIdentity(env)).persisted, 'granted');
});

test('a crash at every step of the first commit keeps the keys', async () => {
  const { openIdentity, inspectIdentity } = await loadStorage();
  const keys = await loadKeys();
  for (const isTearing of [false, true]) {
    let steps = 0;
    for (let index = 0; index < 20; index++) {
      const store = createMemoryStore();
      const env = createEnv({ store });
      store.arm(index, isTearing);
      const isCrash = await crashed(() => openIdentity(env));
      store.disarm();
      if (!isCrash) {
        steps = index;
        break;
      }
      const slot = store.state.files.get('slot-a');
      let written = '';
      try {
        written = (await keys.checkKeyset(slot)).deviceId;
      } catch {
        written = '';
      }
      const opened = await openIdentity(env);
      if (written) assert.equal(opened.keys.deviceId, written);
      const again = await openIdentity(env);
      assert.equal(again.keys.deviceId, opened.keys.deviceId);
      assert.equal(again.isNew, false);
      const report = await inspectIdentity(env);
      assert.equal(report.status, 'complete');
    }
    assert.equal(steps, 3, `init has ${steps} mutating steps`);
  }
});

test('a crash at every step of a rewrite keeps the device', async () => {
  const { openIdentity, rewriteKeyset } = await loadStorage();
  let steps = 0;
  for (const isTearing of [false, true]) {
    for (let index = 0; index < 20; index++) {
      const store = createMemoryStore();
      const env = createEnv({ store });
      const base = await openIdentity(env);
      store.arm(index, isTearing);
      const isCrash = await crashed(() => rewriteKeyset(env));
      store.disarm();
      if (!isCrash) {
        steps = Math.max(steps, index);
        break;
      }
      const opened = await openIdentity(env);
      assert.equal(opened.keys.deviceId, base.keys.deviceId);
      assert.deepEqual(opened.keys.encPublic, base.keys.encPublic);
      assert.ok(opened.seq === 1 || opened.seq === 2);
      const next = await rewriteKeyset(env);
      assert.equal(next, opened.seq + 1);
      const last = await openIdentity(env);
      assert.equal(last.keys.deviceId, base.keys.deviceId);
      assert.equal(last.seq, next);
    }
  }
  assert.equal(steps, 2);
});

test('rewrite alternates slots and spares the committed one', async () => {
  const { openIdentity, rewriteKeyset } = await loadStorage();
  const env = createEnv();
  const base = await openIdentity(env);
  const before = textOf(env.store.state.files.get('slot-a'));
  assert.equal(await rewriteKeyset(env), 2);
  assert.equal(textOf(env.store.state.files.get('slot-a')), before);
  assert.ok(env.store.state.files.has('slot-b'));
  assert.equal(await rewriteKeyset(env), 3);
  assert.notEqual(textOf(env.store.state.files.get('slot-a')), before);
  const last = await openIdentity(env);
  assert.equal(last.seq, 3);
  assert.equal(last.keys.deviceId, base.keys.deviceId);
});

test('quota failure while rewriting keeps the committed state', async () => {
  const { openIdentity, rewriteKeyset } = await loadStorage();
  const store = createMemoryStore();
  const env = createEnv({ store });
  const base = await openIdentity(env);
  const before = snapshot(store);
  const write = store.write;
  store.write = async () => {
    throw new DOMException('full', 'QuotaExceededError');
  };
  assert.equal(await codeOf(rewriteKeyset(env)), 'identity/write-failed');
  store.write = write;
  assert.equal(snapshot(store), before);
  const again = await openIdentity(env);
  assert.equal(again.keys.deviceId, base.keys.deviceId);
});

test('quota failure on first initialization leaves no keys', async () => {
  const { openIdentity, inspectIdentity } = await loadStorage();
  const store = createMemoryStore();
  const env = createEnv({ store });
  const write = store.write;
  store.write = async () => {
    throw new DOMException('full', 'QuotaExceededError');
  };
  assert.equal(await codeOf(openIdentity(env)), 'identity/write-failed');
  store.write = write;
  assert.equal((await inspectIdentity(env)).status, 'fresh');
  assert.equal((await openIdentity(env)).isNew, true);
});

test('genesis is stored once, survives reload and is idempotent', async () => {
  const { openIdentity, saveGenesis } = await loadStorage();
  const records = await loadRecords();
  const env = createEnv();
  const opened = await openIdentity(env);
  const genesis = await genesisFor(opened);
  const userId = await saveGenesis(env, genesis.text);
  assert.equal(userId, genesis.userId);
  assert.equal(await saveGenesis(env, genesis.text), userId);
  const again = await openIdentity(env);
  assert.equal(again.userId, userId);
  const read = await records.readGenesis(again.genesisText);
  assert.equal(read.userId, userId);
  assert.equal(read.device.deviceId, again.keys.deviceId);
});

test('a second different genesis or a foreign one is refused', async () => {
  const { openIdentity, saveGenesis } = await loadStorage();
  const env = createEnv();
  const { opened, genesis } = await committed(env);
  const other = await genesisFor(opened);
  assert.notEqual(other.userId, genesis.userId);
  const code = await codeOf(saveGenesis(env, other.text));
  assert.equal(code, 'identity/genesis');
  const foreign = createEnv();
  const foreignOpened = await openIdentity(foreign);
  const foreignGenesis = await genesisFor(foreignOpened);
  const mismatch = saveGenesis(env, foreignGenesis.text);
  assert.equal(await codeOf(mismatch), 'identity/genesis');
  assert.equal((await openIdentity(env)).userId, genesis.userId);
});

test('a crash at every step of saving genesis stays consistent', async () => {
  const { openIdentity, saveGenesis } = await loadStorage();
  for (let index = 0; index < 10; index++) {
    const store = createMemoryStore();
    const env = createEnv({ store });
    const opened = await openIdentity(env);
    const genesis = await genesisFor(opened);
    store.arm(index);
    const isCrash = await crashed(() => saveGenesis(env, genesis.text));
    store.disarm();
    if (!isCrash) break;
    const reopened = await openIdentity(env);
    assert.equal(reopened.keys.deviceId, opened.keys.deviceId);
    const retry = await saveGenesis(env, genesis.text);
    assert.equal(retry, genesis.userId);
    const last = await openIdentity(env);
    assert.equal(last.userId, genesis.userId);
  }
});

test('corrupt or missing material fails closed', async () => {
  const { openIdentity, inspectIdentity } = await loadStorage();
  const cases = [
    [
      'slot-invalid',
      'identity/corrupt',
      (files) => files.set('slot-a', bytesOf('{')),
    ],
    ['slot-missing', 'identity/lost', (files) => files.delete('slot-a')],
    ['genesis-missing', 'identity/lost', (files) => files.delete('genesis')],
    [
      'genesis-invalid',
      'identity/corrupt',
      (files) => files.set('genesis', bytesOf('nope')),
    ],
  ];
  for (const [reason, code, damage] of cases) {
    const env = createEnv();
    await committed(env);
    damage(env.store.state.files);
    const before = snapshot(env.store);
    assert.equal(await codeOf(openIdentity(env)), code, reason);
    assert.equal(snapshot(env.store), before, `${reason} left files alone`);
    assert.equal((await inspectIdentity(env)).reason, reason);
  }
});

test('a bit flip in the committed slot is corruption', async () => {
  const { openIdentity } = await loadStorage();
  const env = createEnv();
  await committed(env);
  const files = env.store.state.files;
  const text = textOf(files.get('slot-a'));
  const flipped = text.replace(
    /"check":"(.)/,
    (m, c) => m.slice(0, -1) + (c === '0' ? '1' : '0'),
  );
  files.set('slot-a', bytesOf(flipped));
  const before = snapshot(env.store);
  assert.equal(await codeOf(openIdentity(env)), 'identity/corrupt');
  assert.equal(snapshot(env.store), before);
});

test('damaged commit or metadata is repaired from verified keys', async () => {
  const { openIdentity, inspectIdentity } = await loadStorage();
  const env = createEnv();
  const { opened } = await committed(env);
  const files = env.store.state.files;
  files.set('commit', bytesOf('{"x":1}'));
  files.set('metadata', bytesOf('{"x'));
  const again = await openIdentity(env);
  assert.equal(again.keys.deviceId, opened.keys.deviceId);
  assert.ok(again.userId.length === 64);
  assert.equal((await inspectIdentity(env)).status, 'complete');
  files.delete('commit');
  const third = await openIdentity(env);
  assert.equal(third.keys.deviceId, opened.keys.deviceId);
  assert.ok(files.has('commit'));
});

test('an older valid slot replaces a damaged one', async () => {
  const { openIdentity, rewriteKeyset } = await loadStorage();
  const env = createEnv();
  const { opened } = await committed(env);
  await rewriteKeyset(env);
  const files = env.store.state.files;
  files.set('slot-b', bytesOf('garbage'));
  const again = await openIdentity(env);
  assert.equal(again.keys.deviceId, opened.keys.deviceId);
  assert.equal(again.seq, 1);
});

test('slots of different devices are not guessed', async () => {
  const { openIdentity } = await loadStorage();
  const first = createEnv();
  const second = createEnv();
  await openIdentity(first);
  await openIdentity(second);
  const files = new Map();
  files.set('slot-a', first.store.state.files.get('slot-a'));
  files.set('slot-b', second.store.state.files.get('slot-a'));
  const env = createEnv({ store: createMemoryStore(files) });
  assert.equal(await codeOf(openIdentity(env)), 'identity/corrupt');
  assert.equal(files.size, 2);
});

test('metadata or genesis naming another device is corruption', async () => {
  const { openIdentity } = await loadStorage();
  const env = createEnv();
  await committed(env);
  const other = createEnv();
  const foreign = await committed(other);
  env.store.state.files.set('genesis', other.store.state.files.get('genesis'));
  assert.equal(await codeOf(openIdentity(env)), 'identity/corrupt');
  assert.ok(foreign.opened.keys.deviceId);
});

test('reset gives a new device and retires the old one', async () => {
  const { openIdentity, resetIdentity, retiredIds } = await loadStorage();
  const env = createEnv();
  const { opened } = await committed(env);
  env.store.state.files.set('keyring/scope.1', bytesOf('key'));
  const reset = await resetIdentity(env);
  assert.equal(reset.isNew, true);
  assert.notEqual(reset.keys.deviceId, opened.keys.deviceId);
  assert.equal(reset.genesisText, null);
  assert.deepEqual(await retiredIds(env), [opened.keys.deviceId]);
  assert.ok(!env.store.state.files.has('keyring/scope.1'));
  const again = await openIdentity(env);
  assert.equal(again.keys.deviceId, reset.keys.deviceId);
  const second = await resetIdentity(env);
  assert.notEqual(second.keys.deviceId, reset.keys.deviceId);
  assert.notEqual(second.keys.deviceId, opened.keys.deviceId);
  assert.equal((await retiredIds(env)).length, 2);
});

test('reset works on corrupt storage and never reuses an id', async () => {
  const { openIdentity, resetIdentity } = await loadStorage();
  const keys = await loadKeys();
  const env = createEnv();
  await committed(env);
  env.store.state.files.set('slot-a', bytesOf('x'));
  assert.equal(await codeOf(openIdentity(env)), 'identity/corrupt');
  const reset = await resetIdentity(env);
  assert.equal(reset.isNew, true);
  const old = await keys.createKeyset();
  const next = await keys.createKeyset();
  const queue = [old, old, next];
  const retiring = createEnv({ extra: { create: async () => queue.shift() } });
  const first = await openIdentity(retiring);
  assert.equal(first.keys.deviceId, old.deviceId);
  const second = await resetIdentity(retiring);
  assert.equal(second.keys.deviceId, next.deviceId);
});

test('a crash at every step of reset ends with one identity', async () => {
  const { openIdentity, resetIdentity, retiredIds } = await loadStorage();
  let max = 0;
  for (let index = 0; index < 30; index++) {
    const store = createMemoryStore();
    const env = createEnv({ store });
    const { opened } = await committed(env);
    const old = opened.keys.deviceId;
    store.arm(index);
    const isCrash = await crashed(() => resetIdentity(env));
    store.disarm();
    if (!isCrash) {
      max = index;
      break;
    }
    const after = await openIdentity(env);
    const retired = await retiredIds(env);
    if (retired.includes(old)) assert.notEqual(after.keys.deviceId, old);
    else assert.equal(after.keys.deviceId, old);
    const again = await openIdentity(env);
    assert.equal(again.keys.deviceId, after.keys.deviceId);
  }
  assert.ok(max >= 8);
});

test('inspect uses a shared lock and does not write', async () => {
  const { openIdentity, inspectIdentity } = await loadStorage();
  const env = createEnv();
  assert.equal((await inspectIdentity(env)).status, 'fresh');
  await openIdentity(env);
  const before = snapshot(env.store);
  const report = await inspectIdentity(env);
  assert.equal(report.status, 'complete');
  assert.equal(snapshot(env.store), before);
  assert.equal(env.locks.requests.at(-1).mode, 'shared');
});

test('the OPFS adapter stays inside the identity directory', async () => {
  const { openIdentity, resetIdentity } = await loadStorage();
  const { createOpfsStore } =
    await import('../application/static/identity-opfs.js');
  globalThis.FileSystemFileHandle = function FileSystemFileHandle() {};
  globalThis.FileSystemFileHandle.prototype.createWritable = () => null;
  try {
    const storage = createOpfsStorage();
    const store = createOpfsStore(storage);
    assert.equal(await store.read('slot-a'), null);
    assert.deepEqual(await store.list('retired'), []);
    assert.equal(storage.root.entries.size, 0);
    const env = createEnv({ store });
    const first = await openIdentity(env);
    assert.deepEqual([...storage.root.entries.keys()], ['identity']);
    const directory = storage.root.entries.get('identity');
    assert.deepEqual([...directory.entries.keys()].sort(), [
      'commit',
      'metadata',
      'slot-a',
    ]);
    const again = await openIdentity(env);
    assert.equal(again.keys.deviceId, first.keys.deviceId);
    const reset = await resetIdentity(env);
    assert.notEqual(reset.keys.deviceId, first.keys.deviceId);
    assert.deepEqual(await store.list('retired'), [first.keys.deviceId]);
    await store.remove('retired/missing');
    await store.remove('nowhere/file');
  } finally {
    delete globalThis.FileSystemFileHandle;
  }
});

test('the OPFS adapter refuses unsupported platforms', async () => {
  const { createOpfsStore } =
    await import('../application/static/identity-opfs.js');
  assert.throws(() => createOpfsStore({}), { code: 'identity/unavailable' });
  const storage = createOpfsStorage();
  assert.throws(() => createOpfsStore(storage), {
    code: 'identity/unavailable',
  });
});

test('opening with a genesis maker saves one genesis', async () => {
  const { openIdentity, resetIdentity } = await loadStorage();
  const env = createEnv();
  let made = 0;
  const make = async (keys) => {
    made++;
    const opened = { keys };
    return (await genesisFor(opened)).text;
  };
  const [first, second] = await Promise.all([
    openIdentity(env, make),
    openIdentity(env, make),
  ]);
  assert.equal(made, 1);
  assert.equal(first.userId, second.userId);
  assert.equal(first.genesisText, second.genesisText);
  const reset = await resetIdentity(env, make);
  assert.equal(made, 2);
  assert.notEqual(reset.userId, first.userId);
  assert.equal(reset.genesisText.includes(reset.keys.deviceId), true);
});
