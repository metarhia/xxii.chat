'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');

const { identityEnvironment } = require('./fixtures/storage.js');

const STATIC = '../application/static/';
const ENDPOINT = 'https://chat.example';
const NAMES = { userId: 'user', deviceId: 'phone' };

const spkiOf = async (key) => {
  const der = await crypto.subtle.exportKey('spki', key);
  const hash = createHash('sha256').update(Buffer.from(der)).digest('hex');
  return `sha-256:${hash}`;
};

const load = async () => ({
  trust: await import(`${STATIC}node-trust.js`),
  gs: require('globalstorage'),
});

const peerOf = async (keys) => ({
  key: keys.publicKey,
  fingerprint: await spkiOf(keys.publicKey),
});

const setup = async (t, account = NAMES) => {
  const lib = await load();
  const { storage } = await identityEnvironment();
  t.after(() => storage.close());
  const reviews = [];
  const state = { account, admin: account?.deviceId ?? '' };
  const identity = {
    api: { identity: async () => state.account },
    useAccount: (task) => task({ state: () => ({ admin: state.admin }) }),
  };
  const base = {
    storage,
    identity,
    endpoint: ENDPOINT,
    signal: new AbortController().signal,
    onReview: (review) => reviews.push(review),
  };
  return { lib, base, reviews, state };
};

const descriptorOf = (lib, keys, replica = crypto.randomUUID()) => {
  const describe = async ({ endpoint, nonce }) => {
    const data = { endpoint, replica, nonce, sessionId: 's1' };
    const publicKey = await lib.gs.exportKey(keys.publicKey, 'pem');
    const label = 'xxii:node:descriptor:1';
    const signature = await lib.gs.sign(keys.privateKey, label, data);
    return { ...data, publicKey, signature };
  };
  return { load: async () => {}, api: { nodeinfo: { describe } } };
};

const principalOf = (account = NAMES) => ({ ...account, sessionId: 's1' });

const pin = async (setupResult, keys, peer) => {
  const { lib, base } = setupResult;
  const client = descriptorOf(lib, keys);
  client.protection = { endpoint: { peer: { fingerprint: peer.fingerprint } } };
  const principal = principalOf();
  return lib.trust.verifyNodeIdentity({ ...base, client, principal });
};

test('a handshake without account or pin accepts, unpinned', async (t) => {
  const one = await setup(t, null);
  const keys = await one.lib.gs.generateKeys('sign');
  const peer = await peerOf(keys);
  const none = await one.lib.trust.checkNodeKey({ ...one.base, peer });
  assert.deepEqual(none, { accept: true, pinned: '', userId: '' });
  const two = await setup(t);
  const fresh = await two.lib.trust.checkNodeKey({ ...two.base, peer });
  assert.deepEqual(fresh, { accept: true, pinned: '', userId: 'user' });
  assert.deepEqual(two.reviews, []);
});

test('a handshake with the pinned key accepts it as pinned', async (t) => {
  const ctx = await setup(t);
  const keys = await ctx.lib.gs.generateKeys('sign');
  const peer = await peerOf(keys);
  await pin(ctx, keys, peer);
  const found = await ctx.lib.trust.checkNodeKey({ ...ctx.base, peer });
  assert.deepEqual(found, {
    accept: true,
    pinned: peer.fingerprint,
    userId: 'user',
  });
  assert.deepEqual(ctx.reviews, []);
});

test('a handshake with another key is refused for review', async (t) => {
  const ctx = await setup(t);
  const keys = await ctx.lib.gs.generateKeys('sign');
  await pin(ctx, keys, await peerOf(keys));
  const other = await ctx.lib.gs.generateKeys('sign');
  const peer = await peerOf(other);
  const refused = await ctx.lib.trust.checkNodeKey({ ...ctx.base, peer });
  assert.deepEqual(refused, { accept: false, pinned: '', userId: 'user' });
  assert.equal(ctx.reviews.length, 1);
  const [review] = ctx.reviews;
  assert.equal(review.endpoint, ENDPOINT);
  assert.equal(review.userId, 'user');
  assert.equal(review.deviceId, 'phone');
  assert.match(review.previous, /^[0-9a-f]{64}$/);
  assert.match(review.fingerprint, /^[0-9a-f]{64}$/);
  assert.notEqual(review.previous, review.fingerprint);
});

test('the approved review lets the new key in, unpinned', async (t) => {
  const ctx = await setup(t);
  const keys = await ctx.lib.gs.generateKeys('sign');
  await pin(ctx, keys, await peerOf(keys));
  const peer = await peerOf(await ctx.lib.gs.generateKeys('sign'));
  await ctx.lib.trust.checkNodeKey({ ...ctx.base, peer });
  const [approval] = ctx.reviews;
  const given = { ...ctx.base, peer, approval };
  const accepted = await ctx.lib.trust.checkNodeKey(given);
  assert.deepEqual(accepted, { accept: true, pinned: '', userId: 'user' });
  const wrong = { ...approval, fingerprint: 'f'.repeat(64) };
  const refused = await ctx.lib.trust.checkNodeKey({
    ...given,
    approval: wrong,
  });
  assert.equal(refused.accept, false);
  const other = { ...approval, userId: 'someone' };
  const again = await ctx.lib.trust.checkNodeKey({ ...given, approval: other });
  assert.equal(again.accept, false);
});

test('a pin the storage cannot read fails the check', async (t) => {
  const ctx = await setup(t);
  const peer = await peerOf(await ctx.lib.gs.generateKeys('sign'));
  await ctx.base.storage.close();
  await assert.rejects(ctx.lib.trust.checkNodeKey({ ...ctx.base, peer }));
});

test('the descriptor key must be the key of the session', async (t) => {
  const ctx = await setup(t);
  const keys = await ctx.lib.gs.generateKeys('sign');
  const other = await ctx.lib.gs.generateKeys('sign');
  const client = descriptorOf(ctx.lib, keys);
  const principal = principalOf();
  const options = { ...ctx.base, client, principal };
  const given = await peerOf(other);
  client.protection = {
    endpoint: { peer: { fingerprint: given.fingerprint } },
  };
  await assert.rejects(ctx.lib.trust.verifyNodeIdentity(options), {
    code: 'node/key-mismatch',
  });
  client.protection = null;
  await assert.rejects(ctx.lib.trust.verifyNodeIdentity(options), {
    code: 'node/key-mismatch',
  });
  const peer = await peerOf(keys);
  client.protection = { endpoint: { peer: { fingerprint: peer.fingerprint } } };
  const done = await ctx.lib.trust.verifyNodeIdentity(options);
  assert.match(done.fingerprint, /^[0-9a-f]{64}$/);
  const probe = await ctx.lib.trust.checkNodeKey({ ...ctx.base, peer });
  assert.equal(probe.pinned, peer.fingerprint);
});

test('a mismatching session key writes no pin', async (t) => {
  const ctx = await setup(t);
  const keys = await ctx.lib.gs.generateKeys('sign');
  const client = descriptorOf(ctx.lib, keys);
  const other = await peerOf(await ctx.lib.gs.generateKeys('sign'));
  client.protection = {
    endpoint: { peer: { fingerprint: other.fingerprint } },
  };
  const options = { ...ctx.base, client, principal: principalOf() };
  await assert.rejects(ctx.lib.trust.verifyNodeIdentity(options));
  const peer = await peerOf(keys);
  const probe = await ctx.lib.trust.checkNodeKey({ ...ctx.base, peer });
  assert.deepEqual(probe, { accept: true, pinned: '', userId: 'user' });
});

test('a foreign node proves its home before evidence', async () => {
  const { gs, trust } = await load();
  const keys = await gs.generateKeys('sign');
  const peer = await peerOf(keys);
  const client = descriptorOf({ gs }, keys);
  client.protection = { endpoint: { peer } };
  const nonce = crypto.randomUUID();
  const reply = await client.api.nodeinfo.describe({
    endpoint: ENDPOINT,
    nonce,
  });
  const fingerprint = await gs.digest('xxii:node:key:1', reply.publicKey);
  const home = { endpoint: ENDPOINT, replica: reply.replica, fingerprint };
  const check = (patch) =>
    trust.verifyGuestNode({
      client,
      home,
      nonce,
      sessionId: 's1',
      reply,
      ...patch,
    });
  assert.equal(await trust.matchesNodeKey(peer, home), true);
  const other = await gs.generateKeys('sign');
  assert.equal(await trust.matchesNodeKey(await peerOf(other), home), false);
  await check({});
  for (const patch of [
    { sessionId: 's2' },
    { nonce: crypto.randomUUID() },
    { home: { ...home, replica: crypto.randomUUID() } },
    { home: { ...home, fingerprint: 'a'.repeat(64) } },
    { home: { ...home, endpoint: 'https://other.example' } },
    { reply: { ...reply, signature: 'x' } },
    { reply: { ...reply, replica: crypto.randomUUID() } },
    { reply: null },
    { client: {} },
  ]) {
    await assert.rejects(check(patch), { code: 'node/key-mismatch' });
  }
});

test('a false advertised fingerprint fails', async (t) => {
  const { lib, base } = await setup(t);
  const keys = await lib.gs.generateKeys('sign');
  const peer = await peerOf(keys);
  const client = descriptorOf(lib, keys);
  client.protection = { endpoint: { peer } };
  const { describe } = client.api.nodeinfo;
  client.api.nodeinfo.describe = async (args) => {
    const result = await describe(args);
    return { ...result, fingerprint: '9'.repeat(64) };
  };
  await assert.rejects(
    lib.trust.verifyNodeIdentity({
      ...base,
      client,
      principal: principalOf(),
    }),
    { code: 'node/key-mismatch' },
  );
});
