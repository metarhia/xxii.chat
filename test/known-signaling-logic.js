'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { setImmediate: tick } = require('node:timers/promises');

const { identityEnvironment } = require('./fixtures/storage.js');

const STATIC = '../application/static/';
const ENDPOINT = 'https://known.example';
const LOCAL = 'a'.repeat(64);
const REMOTE = 'b'.repeat(64);
const OWNER = { userId: 'user', deviceId: LOCAL };

const fingerprintOf = async (key) => {
  const der = await crypto.subtle.exportKey('spki', key);
  const hash = createHash('sha256').update(Buffer.from(der)).digest('hex');
  return `sha-256:${hash}`;
};

const peerOf = async (keys) => ({
  key: keys.publicKey,
  fingerprint: await fingerprintOf(keys.publicKey),
});

const setup = async (t) => {
  const { Metacom } = await import(`${STATIC}metacom.js`);
  const { createKnownSignaling } = await import(`${STATIC}known-signaling.js`);
  const trust = await import(`${STATIC}node-trust.js`);
  const gs = require('globalstorage');
  const { storage } = await identityEnvironment();
  t.after(() => storage.close());
  const created = [];
  const hooks = { authorize: null, open: null, client: null, report: null };
  const shown = { peer: null };
  const create = Metacom.create;
  Metacom.create = (url, options) => {
    const client = {
      url,
      options,
      calls: [],
      closed: false,
      on() {},
      load: async (...names) => void client.calls.push(['load', ...names]),
      close: () => void (client.closed = true),
      open: async () => {
        await hooks.open?.();
        if (!options.protection) return;
        const accepted = await options.protection.verify(shown.peer);
        if (accepted === true) return;
        throw Object.assign(new Error('Untrusted'), { code: 'EUNTRUSTED' });
      },
    };
    hooks.client?.(client);
    created.push(client);
    return client;
  };
  t.after(() => {
    Metacom.create = create;
  });
  const account = { current: OWNER };
  const identity = {
    api: { identity: async () => account.current },
    useMembership: (task) =>
      task({ status: () => ({ mutable: true, state: { admin: LOCAL } }) }),
  };
  const units = {};
  const signaling = createKnownSignaling({
    proxy: {
      register: (name, api) => Object.assign(units, api),
      broadcast() {},
    },
    identity,
    storage,
    authorize: async () => {
      await hooks.authorize?.();
      return OWNER.userId;
    },
    prepare: async () => true,
    node: () => 'https://home.example',
    report: (error) => (hooks.report ?? assert.ifError)(error),
  });
  t.after(() => signaling.stop());
  const keys = await gs.generateKeys('sign');
  const peer = await peerOf(keys);
  const pin = async (as = OWNER) => {
    const describe = async ({ endpoint, nonce }) => {
      const data = { endpoint, parent: null, nonce, sessionId: 's1' };
      const proof = { ...data, replica: crypto.randomUUID() };
      const label = 'xxii:node:descriptor:1';
      const signature = await gs.sign(keys.privateKey, label, proof);
      const publicKey = await gs.exportKey(keys.publicKey, 'pem');
      return { ...proof, publicKey, signature };
    };
    const client = {
      load: async () => {},
      api: { nodeinfo: { describe } },
      protection: { endpoint: { peer: { fingerprint: peer.fingerprint } } },
    };
    await trust.verifyNodeIdentity({
      storage,
      identity,
      client,
      endpoint: ENDPOINT,
      principal: { ...as, sessionId: 's1' },
      signal: new AbortController().signal,
      onReview() {},
    });
  };
  return {
    signaling: units,
    stop: signaling.stop,
    hooks,
    created,
    gs,
    peer,
    pin,
    account,
    shown,
    identity,
  };
};

const attempt = (ctx) =>
  ctx.signaling.open({ endpoint: ENDPOINT, device: REMOTE });

test('a node without a pin gets a session with any key', async (t) => {
  const ctx = await setup(t);
  ctx.shown.peer = await peerOf(await ctx.gs.generateKeys('sign'));
  await assert.rejects(attempt(ctx), (error) => error.code !== 'EUNTRUSTED');
  assert.equal(ctx.created.length, 1);
  const { protection } = ctx.created[0].options;
  assert.equal(protection.session, 'required');
  assert.equal(await protection.verify(ctx.shown.peer), true);
  assert.equal(await protection.verify(ctx.peer), true);
});

test('an unpinned handshake fails once the account changed', async (t) => {
  const ctx = await setup(t);
  ctx.shown.peer = ctx.peer;
  ctx.hooks.open = async () => {
    ctx.account.current = { userId: 'other', deviceId: LOCAL };
  };
  await assert.rejects(attempt(ctx), { code: 'EUNTRUSTED' });
  assert.deepEqual(ctx.created[0].calls, []);
  assert.equal(ctx.created[0].closed, true);
});

test('a pinned node is joined with a required session', async (t) => {
  const ctx = await setup(t);
  await ctx.pin();
  ctx.shown.peer = ctx.peer;
  await assert.rejects(attempt(ctx), (error) => error.code !== 'EUNTRUSTED');
  const { protection } = ctx.created[0].options;
  assert.equal(protection.session, 'required');
  assert.equal(await protection.verify(ctx.peer), true);
});

test('a pinned node with another key gets no sign-in', async (t) => {
  const ctx = await setup(t);
  await ctx.pin();
  ctx.shown.peer = await peerOf(await ctx.gs.generateKeys('sign'));
  await assert.rejects(attempt(ctx), { code: 'EUNTRUSTED' });
  const [client] = ctx.created;
  assert.equal(client.options.protection.session, 'required');
  assert.deepEqual(client.calls, []);
  assert.equal(client.closed, true);
});

test('a pin of another account does not bind the node', async (t) => {
  const ctx = await setup(t);
  await ctx.pin();
  ctx.account.current = { userId: 'other', deviceId: LOCAL };
  ctx.shown.peer = await peerOf(await ctx.gs.generateKeys('sign'));
  await assert.rejects(attempt(ctx), (error) => error.code !== 'EUNTRUSTED');
  const { protection } = ctx.created[0].options;
  assert.equal(protection.session, 'required');
  assert.equal(await protection.verify(ctx.shown.peer), true);
});

test('an account change during authorization opens no link', async (t) => {
  const ctx = await setup(t);
  await ctx.pin();
  ctx.hooks.authorize = async () => {
    ctx.account.current = { userId: 'other', deviceId: LOCAL };
  };
  await assert.rejects(attempt(ctx), /account changed/);
  assert.equal(ctx.created.length, 0);
});

test('stopping the signalling cancels an open in flight', async (t) => {
  const ctx = await setup(t);
  const gate = Promise.withResolvers();
  ctx.hooks.open = async () => {
    await gate.promise;
  };
  const opening = attempt(ctx);
  await tick();
  assert.equal(ctx.created.length, 1);
  ctx.stop();
  gate.resolve();
  await assert.rejects(opening, { code: 'EUNTRUSTED' });
  assert.deepEqual(ctx.created[0].calls, []);
  assert.equal(ctx.created[0].closed, true);
});

test('a pinned handshake is refused after the account changed', async (t) => {
  const ctx = await setup(t);
  await ctx.pin();
  ctx.shown.peer = ctx.peer;
  ctx.hooks.open = async () => {
    ctx.account.current = { userId: 'other', deviceId: LOCAL };
  };
  await assert.rejects(attempt(ctx), { code: 'EUNTRUSTED' });
  assert.deepEqual(ctx.created[0].calls, []);
});

test('a known-node sign-in names the account it was opened for', async (t) => {
  const auth = await import(`${STATIC}auth.js`);
  const ctx = await setup(t);
  ctx.shown.peer = ctx.peer;
  const asked = [];
  const reports = [];
  ctx.hooks.report = (error) => reports.push(error.code);
  ctx.identity.respond = async (request) => {
    asked.push(request.judged);
    throw Object.assign(new Error('Changed'), { code: 'identity/changed' });
  };
  ctx.hooks.client = (client) => {
    const audience = auth.originAudience(ENDPOINT);
    client.exportBinding = async () => new Uint8Array(32);
    client.api = {
      auth: {
        on() {},
        challenge: async () => {
          const made = await auth.serverChallenge(await audience);
          return { challenge: made.text };
        },
        authenticate: async () => assert.fail('nothing is signed'),
      },
    };
  };
  await assert.rejects(attempt(ctx), /did not authenticate/);
  assert.deepEqual(asked, [OWNER.userId]);
  assert.deepEqual(reports, ['identity/changed']);
  assert.equal(ctx.created[0].closed, true);
});
