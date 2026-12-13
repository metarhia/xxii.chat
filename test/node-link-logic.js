'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { setImmediate: tick } = require('node:timers/promises');

const { identityEnvironment } = require('./fixtures/storage.js');

const STATIC = '../application/static/';
const ENDPOINT = 'https://chat.example';
const OWNER = { userId: 'user', deviceId: 'phone' };

const loadUpstream = async () => {
  const scope = {
    location: { origin: ENDPOINT },
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.self = scope;
  try {
    return await import(`${STATIC}selected-upstream.js`);
  } finally {
    delete globalThis.self;
  }
};

const fingerprintOf = async (key) => {
  const der = await crypto.subtle.exportKey('spki', key);
  const hash = createHash('sha256').update(Buffer.from(der)).digest('hex');
  return `sha-256:${hash}`;
};

const linkOf = (peer) => ({
  protection: { endpoint: { peer: { fingerprint: peer.fingerprint } } },
});

const signedIn = { restore: async () => ({ state: 'authenticated' }) };

const signable = async (upstream, link) => {
  const session = await upstream.signIn(signedIn, link, ENDPOINT);
  return session !== null;
};

const peerOf = async (keys) => ({
  key: keys.publicKey,
  fingerprint: await fingerprintOf(keys.publicKey),
});

const setup = async (t, extra = {}) => {
  const { createSelectedUpstream } = await loadUpstream();
  const trust = await import(`${STATIC}node-trust.js`);
  const gs = require('globalstorage');
  const { storage } = await identityEnvironment();
  t.after(() => storage.close());
  const sent = [];
  const methods = {};
  const proxy = {
    register: (unit, api) => Object.assign(methods, { [unit]: api }),
    broadcast: (name, state) => sent.push([name, state]),
  };
  const account = { current: OWNER, hold: null };
  const identity = {
    api: {
      identity: async () => {
        const { current, hold } = account;
        if (hold) await hold;
        return current;
      },
    },
    useMembership: (task) =>
      task({ status: () => ({ mutable: true, state: { admin: 'phone' } }) }),
  };
  const options = { storage, identity, proxy, report: assert.ifError };
  const upstream = createSelectedUpstream({
    ...options,
    onDesired() {},
    ...extra,
  });
  const keys = await gs.generateKeys('sign');
  const peer = await peerOf(keys);
  const pin = async (as = OWNER, signing = keys, print = peer) => {
    const describe = async ({ endpoint, nonce }) => {
      const data = { endpoint, parent: null, nonce, sessionId: 's1' };
      const replica = crypto.randomUUID();
      const proof = { ...data, replica };
      const label = 'xxii:node:descriptor:1';
      const signature = await gs.sign(signing.privateKey, label, proof);
      const publicKey = await gs.exportKey(signing.publicKey, 'pem');
      return { ...proof, publicKey, signature };
    };
    const client = {
      load: async () => {},
      api: { nodeinfo: { describe } },
      protection: { endpoint: { peer: { fingerprint: print.fingerprint } } },
    };
    const principal = { ...as, sessionId: 's1' };
    const signal = new AbortController().signal;
    const given = { storage, identity, client, endpoint: ENDPOINT };
    await trust.verifyNodeIdentity({
      ...given,
      principal,
      signal,
      onReview() {},
    });
  };
  return { upstream, sent, methods, gs, peer, pin, account, storage, trust };
};

test('the node state names the key a handshake matched', async (t) => {
  const ctx = await setup(t);
  assert.equal(ctx.upstream.state().pinned, '');
  assert.equal(await ctx.upstream.checkNode(ctx.peer, ENDPOINT), true);
  assert.equal(ctx.upstream.state().pinned, '');
  await ctx.pin();
  assert.equal(await ctx.upstream.checkNode(ctx.peer, ENDPOINT), true);
  assert.equal(ctx.upstream.state().pinned, ctx.peer.fingerprint);
  assert.equal(ctx.sent.at(-1)[0], 'uplink/changed');
  assert.equal(ctx.sent.at(-1)[1].pinned, ctx.peer.fingerprint);
});

test('a key other than the pin is refused for review', async (t) => {
  const ctx = await setup(t);
  await ctx.pin();
  await ctx.upstream.checkNode(ctx.peer, ENDPOINT);
  const other = await peerOf(await ctx.gs.generateKeys('sign'));
  assert.equal(await ctx.upstream.checkNode(other, ENDPOINT), false);
  const state = ctx.upstream.state();
  assert.equal(state.pinned, '');
  assert.equal(state.review.endpoint, ENDPOINT);
  assert.equal(state.review.userId, 'user');
  assert.equal(ctx.sent.at(-1)[1].review.endpoint, ENDPOINT);
  assert.equal(await ctx.upstream.checkNode(ctx.peer, ENDPOINT), true);
  assert.equal(ctx.upstream.state().review, null);
  assert.equal(ctx.upstream.state().pinned, ctx.peer.fingerprint);
});

test('the approved review lets a new key through, unpinned', async (t) => {
  const ctx = await setup(t);
  await ctx.pin();
  const other = await peerOf(await ctx.gs.generateKeys('sign'));
  await ctx.upstream.checkNode(other, ENDPOINT);
  const { review } = ctx.upstream.state();
  assert.equal(await ctx.upstream.checkNode(other, ENDPOINT, review), true);
  assert.equal(ctx.upstream.state().pinned, '');
});

test('a pin is told only for the node it was found for', async (t) => {
  const ctx = await setup(t);
  await ctx.pin();
  await ctx.upstream.checkNode(ctx.peer, ENDPOINT);
  await ctx.upstream.checkNode(ctx.peer, 'https://other.example');
  assert.equal(ctx.upstream.state().pinned, ctx.peer.fingerprint);
  assert.equal(ctx.upstream.state().endpoint, ENDPOINT);
});

test('a tab asks the worker to open the halted node link again', async (t) => {
  const calls = [];
  const open = async () => calls.push('open');
  const ctx = await setup(t, { open });
  assert.equal(typeof ctx.methods.uplink.retry, 'function');
  assert.equal(await ctx.methods.uplink.retry(), true);
  assert.deepEqual(calls, ['open']);
  const failing = await setup(t, {
    open: async () => {
      throw new Error('EUNTRUSTED');
    },
    report: () => {},
  });
  assert.equal(await failing.methods.uplink.retry(), false);
});

const BOB = { userId: 'bob', deviceId: 'tablet' };

test('a pin matched for one account is not told for another', async (t) => {
  const ctx = await setup(t);
  await ctx.pin();
  await ctx.upstream.checkNode(ctx.peer, ENDPOINT);
  assert.equal(ctx.upstream.state().pinned, ctx.peer.fingerprint);
  ctx.account.current = BOB;
  assert.equal(await ctx.upstream.checkNode(ctx.peer, ENDPOINT), true);
  assert.equal(ctx.upstream.state().pinned, '');
  const second = await ctx.gs.generateKeys('sign');
  const print = await peerOf(second);
  await ctx.pin(BOB, second, print);
  assert.equal(await ctx.upstream.checkNode(ctx.peer, ENDPOINT), false);
  assert.equal(ctx.upstream.state().pinned, '');
  assert.equal(await ctx.upstream.checkNode(print, ENDPOINT), true);
  assert.equal(ctx.upstream.state().pinned, print.fingerprint);
});

test('a new account clears the pin, then opens the link again', async (t) => {
  const seen = [];
  const holder = {};
  const open = async () => {
    seen.push(['open', holder.ctx.upstream.state()]);
  };
  const release = async () => {
    seen.push(['release', holder.ctx.upstream.state()]);
  };
  const ctx = await setup(t, { open, release });
  holder.ctx = ctx;
  await ctx.pin();
  await ctx.upstream.checkNode(ctx.peer, ENDPOINT);
  const other = await peerOf(await ctx.gs.generateKeys('sign'));
  await ctx.upstream.checkNode(other, ENDPOINT);
  assert.notEqual(ctx.upstream.state().review, null);
  await ctx.upstream.checkNode(ctx.peer, ENDPOINT);
  assert.equal(ctx.upstream.state().pinned, ctx.peer.fingerprint);
  await ctx.upstream.checkNode(other, ENDPOINT);
  await ctx.upstream.checkNode(ctx.peer, ENDPOINT);
  ctx.account.current = BOB;
  await ctx.upstream.accountChanged();
  assert.deepEqual(
    seen.map((entry) => entry[0]),
    ['release', 'open'],
  );
  for (const entry of seen) {
    assert.equal(entry[1].pinned, '');
    assert.equal(entry[1].review, null);
  }
  assert.equal(ctx.sent.at(-1)[1].pinned, '');
  ctx.account.current = null;
  await ctx.upstream.accountChanged();
  assert.equal(seen.length, 4);
  assert.equal(ctx.upstream.state().pinned, '');
});

test('a changed review of the sign-in forgets the matched pin', async (t) => {
  const ctx = await setup(t);
  await ctx.pin();
  await ctx.upstream.checkNode(ctx.peer, ENDPOINT);
  assert.equal(ctx.upstream.state().pinned, ctx.peer.fingerprint);
  const second = await ctx.gs.generateKeys('sign');
  const print = await peerOf(second);
  const describe = async ({ endpoint, nonce }) => {
    const data = { endpoint, parent: null, nonce, sessionId: 's1' };
    const proof = { ...data, replica: crypto.randomUUID() };
    const label = 'xxii:node:descriptor:1';
    const signature = await ctx.gs.sign(second.privateKey, label, proof);
    const publicKey = await ctx.gs.exportKey(second.publicKey, 'pem');
    return { ...proof, publicKey, signature };
  };
  const client = {
    load: async () => {},
    api: { nodeinfo: { describe } },
    protection: { endpoint: { peer: { fingerprint: print.fingerprint } } },
  };
  const principal = { ...OWNER, sessionId: 's1' };
  const signal = new AbortController().signal;
  await assert.rejects(
    ctx.upstream.verifyNode(client, ENDPOINT, principal, signal, null),
    { code: 'node/identity-changed' },
  );
  assert.equal(ctx.upstream.state().pinned, '');
  assert.equal(ctx.upstream.state().review.endpoint, ENDPOINT);
});

test('an account change waits for a pending selection', async (t) => {
  const calls = [];
  const open = async () => void calls.push('open');
  const release = async () => void calls.push('release');
  const ctx = await setup(t, { open, release });
  const selection = ctx.upstream.restore();
  ctx.account.current = BOB;
  await ctx.upstream.accountChanged();
  await selection;
  assert.deepEqual(calls, ['release', 'open']);
});

test('a handshake that straddles the switch is refused', async (t) => {
  const ctx = await setup(t, { open: async () => {} });
  await ctx.pin();
  const gate = Promise.withResolvers();
  ctx.account.hold = gate.promise;
  const straddling = ctx.upstream.checkNode(ctx.peer, ENDPOINT);
  ctx.account.hold = null;
  ctx.account.current = BOB;
  await ctx.upstream.accountChanged();
  gate.resolve();
  assert.equal(await straddling, false);
  const state = ctx.upstream.state();
  assert.equal(state.pinned, '');
  assert.equal(state.review, null);
  assert.equal(ctx.sent.at(-1)[1].pinned, '');
});

test('a sign-in needs a node judged for the current account', async (t) => {
  const ctx = await setup(t, { open: async () => {} });
  const link = linkOf(ctx.peer);
  assert.equal(await signable(ctx.upstream, link), false);
  await ctx.upstream.checkNode(ctx.peer, ENDPOINT);
  assert.equal(await signable(ctx.upstream, link), true);
  ctx.account.current = BOB;
  assert.equal(await signable(ctx.upstream, link), false);
  await ctx.upstream.accountChanged();
  assert.equal(await signable(ctx.upstream, link), false);
  await ctx.upstream.checkNode(ctx.peer, ENDPOINT);
  assert.equal(await signable(ctx.upstream, link), true);
  ctx.account.current = null;
  assert.equal(await signable(ctx.upstream, link), false);
});

test('a node link signs in only when judged for the owner', async (t) => {
  const { Metacom } = await import(`${STATIC}metacom.js`);
  const ctx = await setup(t);
  const clients = [];
  const create = Metacom.create;
  Metacom.create = (url, options) => {
    const client = {
      ...linkOf(ctx.peer),
      calls: [],
      closed: false,
      on() {},
      close: () => void (client.closed = true),
      load: async (...names) => void client.calls.push(['load', ...names]),
      call: async (...args) => void client.calls.push(['call', ...args]),
      open: async () => {
        await options.protection.verify(ctx.peer);
        ctx.account.current = BOB;
        options.restore(client).catch(() => {});
      },
    };
    clients.push(client);
    return client;
  };
  t.after(() => {
    Metacom.create = create;
  });
  const request = { endpoint: ENDPOINT, approved: true };
  await assert.rejects(ctx.methods.uplink.switch(request), /not judged/);
  assert.equal(clients.length, 1);
  assert.deepEqual(clients[0].calls, []);
  assert.equal(clients[0].closed, true);
});

test('a head is published only over a node judged for the owner', async (t) => {
  const ctx = await setup(t);
  const calls = [];
  const link = linkOf(ctx.peer);
  const other = linkOf({ fingerprint: 'sha-256:other' });
  const auth = {
    restore: async (client, judged) => {
      calls.push([client, judged]);
      return { state: 'authenticated' };
    },
  };
  assert.equal(await ctx.upstream.signIn(auth, link, ENDPOINT), null);
  await ctx.upstream.checkNode(ctx.peer, ENDPOINT);
  assert.deepEqual(await ctx.upstream.signIn(auth, link, ENDPOINT), {
    state: 'authenticated',
  });
  ctx.account.current = BOB;
  assert.equal(await ctx.upstream.signIn(auth, other, ENDPOINT), null);
  ctx.account.current = null;
  assert.equal(await ctx.upstream.signIn(auth, other, ENDPOINT), null);
  assert.deepEqual(calls, [[link, OWNER.userId]]);
});

test('a first boot judges the node under the new identity', async (t) => {
  const { createSelectedUpstream } = await loadUpstream();
  const { createIdentityService } = await import(`${STATIC}identity.js`);
  const gs = require('globalstorage');
  const env = await identityEnvironment();
  t.after(() => env.storage.close());
  const identity = createIdentityService({ createEnv: () => env });
  const proxy = { register() {}, broadcast() {} };
  const upstream = createSelectedUpstream({
    storage: env.storage,
    identity,
    proxy,
    report: assert.ifError,
    onDesired() {},
  });
  assert.equal((await identity.api.state()).state, 'starting');
  const peer = await peerOf(await gs.generateKeys('sign'));
  assert.equal(await upstream.checkNode(peer, ENDPOINT), true);
  const link = linkOf(peer);
  assert.equal(await signable(upstream, link), true);
  const own = await identity.api.identity();
  assert.equal(own.userId.length > 0, true);
  const auth = { restore: async () => ({ state: 'authenticated' }) };
  assert.notEqual(await upstream.signIn(auth, link, ENDPOINT), null);
});

test('an account change closes a candidate still judging', async (t) => {
  const { Metacom } = await import(`${STATIC}metacom.js`);
  const ctx = await setup(t, { open: async () => {} });
  const clients = [];
  const create = Metacom.create;
  Metacom.create = () => {
    const client = { closed: false, on() {} };
    client.open = () =>
      new Promise((resolve, reject) => {
        client.fail = reject;
      });
    client.close = () => {
      client.closed = true;
      client.fail?.(new Error('Connection closed'));
    };
    clients.push(client);
    return client;
  };
  t.after(() => {
    Metacom.create = create;
  });
  const request = { endpoint: ENDPOINT, approved: true };
  const selecting = ctx.methods.uplink.switch(request);
  await tick();
  assert.equal(clients.length, 1);
  ctx.account.current = BOB;
  await ctx.upstream.accountChanged();
  await assert.rejects(selecting, /Connection closed/);
  assert.equal(clients[0].closed, true);
});

test('a refused handshake makes no link signable', async (t) => {
  const ctx = await setup(t);
  await ctx.pin();
  const other = await peerOf(await ctx.gs.generateKeys('sign'));
  assert.equal(await ctx.upstream.checkNode(other, ENDPOINT), false);
  assert.equal(await signable(ctx.upstream, linkOf(other)), false);
  assert.equal(await signable(ctx.upstream, linkOf(ctx.peer)), false);
});

test('another endpoint or key does not make a link signable', async (t) => {
  const ctx = await setup(t);
  const elsewhere = 'https://other.example';
  assert.equal(await ctx.upstream.checkNode(ctx.peer, elsewhere), true);
  assert.equal(await signable(ctx.upstream, linkOf(ctx.peer)), false);
  const stranger = await peerOf(await ctx.gs.generateKeys('sign'));
  assert.equal(await ctx.upstream.checkNode(stranger, ENDPOINT), true);
  assert.equal(await signable(ctx.upstream, linkOf(ctx.peer)), false);
  assert.equal(await signable(ctx.upstream, linkOf(stranger)), true);
  const auth = { restore: async () => ({ state: 'authenticated' }) };
  const link = linkOf(ctx.peer);
  assert.equal(await ctx.upstream.signIn(auth, link, ENDPOINT), null);
});

test('a re-accepted node stays signable among newer judgements', async (t) => {
  const ctx = await setup(t);
  const link = linkOf(ctx.peer);
  const others = (from, count) =>
    Array.from({ length: count }, (_, i) => `https://n${from + i}.example`);
  assert.equal(await ctx.upstream.checkNode(ctx.peer, ENDPOINT), true);
  for (const endpoint of others(0, 7)) {
    assert.equal(await ctx.upstream.checkNode(ctx.peer, endpoint), true);
  }
  assert.equal(await ctx.upstream.checkNode(ctx.peer, ENDPOINT), true);
  for (const endpoint of others(7, 1)) {
    assert.equal(await ctx.upstream.checkNode(ctx.peer, endpoint), true);
  }
  assert.equal(await signable(ctx.upstream, link), true);
  for (const endpoint of others(8, 7)) {
    await ctx.upstream.checkNode(ctx.peer, endpoint);
  }
  assert.equal(await signable(ctx.upstream, link), false);
});
