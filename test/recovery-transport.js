'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Metacom } = require('metacom');
const {
  open,
  generateKeys,
  exportKey,
  verify,
  Permissions,
} = require('globalstorage');
const { defer, temporary } = require('./harness.js');

const scope = 'room';
const rights = [{ scope, read: true, write: true, delete: true }];
const grants = () => Permissions.local(rights);
const remote = async (t, location, keys) => {
  const file = path.join(__dirname, 'fixtures/recovery-host.cjs');
  const privateKey = await exportKey(keys.privateKey, 'pem');
  const host = fork(file, [], {
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const exited = once(host, 'exit');
  const stopHost = async () => {
    const timer = setTimeout(() => host.kill('SIGKILL'), 5000);
    try {
      if (host.connected) host.send('stop');
      await exited;
    } finally {
      clearTimeout(timer);
    }
  };
  defer(t, stopHost);
  const ready = once(host, 'message');
  const secret = randomUUID();
  host.send({ path: location, privateKey, secret });
  const [{ port }] = await Promise.race([
    ready,
    exited.then(() => {
      throw new Error('Recovery host exited');
    }),
  ]);
  const connection = await Metacom.connect(`ws://127.0.0.1:${port}/`);
  defer(t, () => connection.close());
  const stop = () => {
    connection.close();
    return stopHost();
  };
  await connection.load('session', 'globalstorage');
  const attach = async (local, publicKey, options = {}) => {
    const challenge = randomUUID();
    const grant = await connection.api.session.open({
      challenge,
      proof: secret,
    });
    const verifyIdentity = (boundary) =>
      boundary.replica === grant.replica &&
      verify(
        publicKey,
        'test:recovery:node',
        [challenge, boundary.replica, grant.token],
        grant.signature,
      );
    return local.sync.attach(connection, {
      peer: 'selected-node',
      mode: 'manual',
      access: grants(),
      token: grant.token,
      verify: verifyIdentity,
      ...options,
    });
  };
  const replace = async (path) => {
    const ready = once(host, 'message');
    host.send({ path });
    await ready;
  };
  return { attach, stop, replace };
};

const inspect = async (location, use) => {
  const store = await open({ path: location });
  try {
    return await use(store);
  } finally {
    await store.close();
  }
};

test('native restored nodes reconcile only authorized records', async (t) => {
  const root = temporary(t, 'gs-recovery-');
  const at = (name) => path.join(root, name);
  const keys = await generateKeys('sign');
  const local = await open({ path: at('local') });
  defer(t, () => local.close());
  await inspect(at('origin'), () => {});
  await fs.cp(at('origin'), at('restored'), { recursive: true });
  let node = await remote(t, at('origin'), keys);
  await node.attach(local, keys.publicKey, { direction: 'push' });
  const id = await local.insert({ text: 'published' }, { scope });
  const hidden = await local.insert(
    { private: true },
    { scope, sync: 'local' },
  );
  const tombstone = await local.insert({ old: true }, { scope });
  await local.delete(tombstone);
  await local.sync.sync();
  await local.sync.detach();
  await node.stop();
  const pending = await local.insert({ offline: true }, { scope });
  node = await remote(t, at('restored'), keys);
  assert.equal(
    (await node.attach(local, keys.publicKey, { allowReset: false })).reason,
    'reset',
  );
  await local.sync.detach();
  assert.equal((await node.attach(local, keys.publicKey)).status, 'active');
  await local.sync.sync();
  await local.sync.detach();
  await node.stop();
  await inspect(at('restored'), async (store) => {
    assert.deepEqual(await store.get(id), { text: 'published' });
    assert.deepEqual(await store.get(pending), { offline: true });
    assert.equal((await store.metadata(tombstone))?.deleted, true);
    assert.equal(await store.has(hidden), false);
  });
  assert.deepEqual(await local.get(hidden), { private: true });
  node = await remote(t, at('empty'), keys);
  assert.equal((await node.attach(local, keys.publicKey)).status, 'active');
  await local.sync.sync();
  await local.sync.detach();
  await node.stop();
  assert.deepEqual(await inspect(at('empty'), (store) => store.get(pending)), {
    offline: true,
  });
  // Same URL label, new node key and new data root.
  const nextKeys = await generateKeys('sign');
  node = await remote(t, at('replacement'), nextKeys);
  assert.deepEqual(await node.attach(local, keys.publicKey), {
    status: 'suspended',
    reason: 'identity',
  });
  await assert.rejects(local.sync.sync(), { code: 'EDETACHED' });
  await assert.rejects(local.sync.recover({ approve: false }), {
    code: 'ETRUST',
  });
  await local.sync.recover({ approve: true });
  await local.sync.detach();
  assert.equal((await node.attach(local, nextKeys.publicKey)).status, 'active');
  await local.sync.sync();
  await local.sync.detach();
  await node.stop();
  await inspect(at('replacement'), async (store) => {
    assert.deepEqual(await store.get(id), { text: 'published' });
    assert.equal(await store.has(hidden), false);
    assert.equal((await store.metadata(tombstone)).deleted, true);
  });
});
