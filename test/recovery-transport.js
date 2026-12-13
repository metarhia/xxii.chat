'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Metacom } = require('metacom');
const {
  open,
  generateKeys,
  exportKey,
  importKey,
  verify,
  verifyCheckpoint,
  Permissions,
} = require('globalstorage');

const scope = 'room';
const rights = [{ scope, read: true, write: true, delete: true }];
const grants = () => Permissions.local(rights);
const dir = async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gs-recovery-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return (name) => path.join(root, name);
};
const remote = async (t, location, keys, mode) => {
  const file = path.join(__dirname, 'fixtures/recovery-host.cjs');
  const host = fork(file, [], {
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const exited = once(host, 'exit');
  const ready = once(host, 'message');
  const secret = randomUUID();
  const privateKey = await exportKey(keys.privateKey, 'pem');
  host.send({ path: location, privateKey, secret, mode });
  const [{ port }] = await Promise.race([
    ready,
    exited.then(() => {
      throw new Error('Recovery host exited');
    }),
  ]);
  const connection = await Metacom.connect('ws://127.0.0.1:' + port + '/');
  let closing;
  const stop = () => {
    if (!closing) {
      connection.close();
      if (host.connected) host.send('stop');
      closing = exited;
    }
    return closing;
  };
  t.after(stop);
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
  const at = await dir(t);
  const keys = await generateKeys('sign');
  const local = await open({ path: at('local') });
  t.after(() => local.close());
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

test('native nodes quarantine a contradictory signed history', async (t) => {
  const at = await dir(t);
  const transportKeys = await generateKeys('sign');
  const period = 300000;
  let now = Date.UTC(2026, 1, 4, 12, 10);
  const clock = t.mock.method(Date, 'now', () => now);
  const initial = await open({ path: at('earlier'), audit: true });
  const signer = 'audit-checkpoint';
  const anchorKey = await initial.keys.loadOrCreate(signer, 'sign');
  const provisioned = {
    publicKey: await initial.keys.export(signer, 'pem'),
    privateKey: await initial.keys.export(signer, 'pem', { private: true }),
  };
  const signingKeys = {
    publicKey: await importKey(provisioned.publicKey, 'sign', 'public'),
    privateKey: await importKey(provisioned.privateKey, 'sign', 'private'),
  };
  const issuer = {
    chain: initial.chain.id,
    signer,
    publicKey: anchorKey.publicKey,
  };
  await initial.audit({ event: 'shared past' });
  await initial.seal(now + period);
  const past = await initial.checkpoints.latest();
  await initial.close();
  now += period;
  const remoteOnly = randomUUID();
  const headers = [];
  for (const label of ['accepted', 'forked']) {
    await fs.cp(at('earlier'), at(label), { recursive: true });
    const branch = await open({ path: at(label), audit: true });
    await branch.insert({ history: label }, { scope, id: remoteOnly });
    await branch.audit({ branch: label });
    await branch.seal(now + period);
    headers.push(await branch.checkpoints.latest());
    await branch.close();
  }
  const changedChain = await open({
    path: at('changed'),
    audit: true,
    checkpointSigner: { ...signingKeys, keyId: signer },
  });
  await changedChain.keys.import(signer, 'sign', provisioned);
  await changedChain.audit({ event: 'independent history' });
  await changedChain.seal(now + period);
  const unrelated = await changedChain.checkpoints.latest();
  assert.notEqual(unrelated.chain, issuer.chain);
  assert.equal(
    await verifyCheckpoint(unrelated, { ...issuer, chain: unrelated.chain }),
    true,
  );
  await changedChain.close();
  clock.mock.restore();
  const [accepted, forked] = headers;
  assert.equal(accepted.signer, forked.signer);
  assert.equal(accepted.chain, forked.chain);
  assert.equal(accepted.start, forked.start);
  assert.notEqual(accepted.root, forked.root);
  for (const anchor of [past, accepted, forked]) {
    assert.equal(await verifyCheckpoint(anchor, issuer), true);
  }
  let local = await open({ path: at('local') });
  const options = {
    checkpointKey: issuer.publicKey,
    verifyAnchor: (anchor) => verifyCheckpoint(anchor, issuer),
  };
  let node = await remote(t, at('accepted'), transportKeys, 'audit');
  assert.equal(
    (await node.attach(local, transportKeys.publicKey, options)).status,
    'active',
  );
  await local.sync.sync();
  assert.deepEqual(await local.get(remoteOnly), { history: 'accepted' });
  await local.sync.detach();
  await node.stop();
  await local.close();
  // No accepted anchor, identity decision, or pending edit lives only in RAM.
  local = await open({ path: at('local') });
  t.after(() => local.close());
  const pending = await local.insert({ localWork: 1 }, { scope });
  const folder = at('local/sync');
  const [name] = (await fs.readdir(folder)).filter((n) => n.endsWith('.json'));
  const state = async () =>
    JSON.parse(await fs.readFile(path.join(folder, name), 'utf8'));
  const first = await state();
  assert.equal(first.anchor.root, accepted.root);
  node = await remote(t, at('accepted'), transportKeys, 'audit');
  const stalled = Promise.withResolvers();
  const release = Promise.withResolvers();
  const delayed = {
    ...options,
    verifyRecovery: async () => {
      stalled.resolve();
      return release.promise;
    },
  };
  assert.equal(
    (await node.attach(local, transportKeys.publicKey, delayed)).status,
    'active',
  );
  await node.replace(at('forked'));
  await local.sync.sync();
  assert.equal(local.sync.state.reason, 'integrity');
  await node.stop();
  assert.equal(local.sync.state.reason, 'integrity');
  const pendingApproval = local.sync.recover({ approve: true, anchor: forked });
  await stalled.promise;
  await local.sync.detach();
  release.resolve(true);
  await assert.rejects(pendingApproval, { code: 'EDETACHED' });
  assert.deepEqual(await state(), first);
  for (const [label, reason] of [
    ['earlier', 'integrity'],
    ['forked', 'integrity'],
    ['empty', 'unverified'],
    ['changed', 'unverified'],
  ]) {
    node = await remote(t, at(label), transportKeys, 'audit');
    assert.deepEqual(
      await node.attach(local, transportKeys.publicKey, options),
      { status: 'suspended', reason },
    );
    await assert.rejects(local.sync.sync(), { code: 'EDETACHED' });
    await assert.rejects(
      local.sync.recover({ approve: true, anchor: forked }),
      { code: 'EACCESS' },
    );
    assert.deepEqual(await state(), first);
    assert.deepEqual(await local.get(remoteOnly), { history: 'accepted' });
    assert.deepEqual(await local.get(pending), { localWork: 1 });
    await local.sync.detach();
    await node.stop();
    await inspect(at(label), async (store) => {
      assert.equal(await store.has(pending), false);
      if (label === 'forked') {
        assert.deepEqual(await store.get(remoteOnly), { history: 'forked' });
      }
    });
  }
  node = await remote(t, at('forked'), transportKeys, 'audit');
  const recovery = {
    ...options,
    verifyRecovery: async (last, next) =>
      last.root === accepted.root &&
      next.anchor.root === forked.root &&
      verifyCheckpoint(next.anchor, issuer),
  };
  assert.equal(
    (await node.attach(local, transportKeys.publicKey, recovery)).reason,
    'integrity',
  );
  await local.sync.recover({ approve: true, anchor: forked });
  assert.equal((await state()).previousAnchors.at(-1).root, accepted.root);
  await local.sync.detach();
  assert.equal(
    (await node.attach(local, transportKeys.publicKey, options)).status,
    'active',
  );
  await local.sync.sync();
  await local.sync.detach();
  await node.stop();
  assert.equal(
    await inspect(at('forked'), (store) => store.has(pending)),
    true,
  );
});
