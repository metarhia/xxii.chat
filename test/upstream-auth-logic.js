'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { identityEnvironment } = require('./fixtures/storage.js');

const STATIC = '../application/static/';
const ORIGIN = 'https://chat.example';

const supported = async () => ({ supported: true, suite: 'x', missing: [] });

const load = async () => ({
  service: await import(STATIC + 'identity.js'),
  upstream: await import(STATIC + 'upstream-auth.js'),
  auth: await import(STATIC + 'auth.js'),
  cache: await import(STATIC + 'membership-cache.js'),
  store: await import(STATIC + 'membership-store.js'),
  ids: await import(STATIC + 'ids.js'),
});

const serviceOf = async (lib) => {
  const environment = await identityEnvironment();
  return lib.service.createIdentityService({
    check: supported,
    createEnv: () => environment,
  });
};

const coded = (code) => {
  const error = new Error(code);
  error.code = code;
  return error;
};

const serverOf = (lib, options = {}) => {
  const { origin = ORIGIN } = options;
  const table = lib.auth.createChallengeTable();
  const state = { cache: lib.cache.createMembershipCache() };
  const owner = {};
  const conn = lib.ids.randomId();
  const seen = { challenges: 0, responses: [], loads: [], principals: [] };
  const listeners = new Map();
  const api = {
    challenge: async (args) => {
      seen.challenges++;
      if (options.hang) return new Promise(() => {});
      const audience = await lib.auth.originAudience(args.origin ?? origin);
      const made = await lib.auth.serverChallenge(audience, conn);
      table.issue(owner, made);
      return { challenge: made.text, ttl: 30000 };
    },
    authenticate: async ({ response }) => {
      seen.responses.push(response);
      const { record } = await lib.auth.readResponse(response);
      const issued = table.take(owner, record.challenge);
      const audience = await lib.auth.originAudience(origin);
      const expect = lib.auth.serverExpect(audience, conn);
      const { cache } = state;
      const done = await lib.auth.verifyResponse({
        text: response,
        issued,
        cache,
        expect,
      });
      seen.principals.push(done.principal);
      return done.principal;
    },
    on: (name, listener) => listeners.set(name, listener),
  };
  const load = async (...units) => seen.loads.push(units);
  const metacom = { load, api: options.old ? {} : { auth: api } };
  return { metacom, seen, listeners, state };
};

const setup = async (extra = {}) => {
  const lib = await load();
  const identity = await serviceOf(lib);
  const reports = [];
  const upstream = lib.upstream.createUpstreamAuth({
    identity,
    origin: ORIGIN,
    report: (error) => reports.push(error),
    ...extra,
  });
  return { lib, identity, upstream, reports };
};

test('the worker authenticates its upstream connection', async () => {
  const ctx = await setup();
  const server = serverOf(ctx.lib);
  assert.equal(ctx.upstream.state().state, 'idle');
  const state = await ctx.upstream.restore(server.metacom);
  const identity = await ctx.identity.api.identity();
  assert.equal(state.state, 'authenticated');
  assert.equal(state.userId, identity.userId);
  assert.equal(state.deviceId, identity.deviceId);
  assert.equal(state.sessionId.length, 22);
  assert.deepEqual(server.seen.loads, [['auth']]);
  assert.equal(server.seen.principals[0].deviceId, identity.deviceId);
  assert.ok(server.seen.responses[0].includes('"proof"'));
  assert.deepEqual(ctx.upstream.state(), state);
  assert.equal(ctx.reports.length, 0);
});

test('reauthentication can reuse known membership', async () => {
  const ctx = await setup();
  const server = serverOf(ctx.lib);
  const first = await ctx.upstream.restore(server.metacom);
  const again = await ctx.upstream.restore(server.metacom);
  assert.equal(again.state, 'authenticated');
  assert.notEqual(again.sessionId, first.sessionId);
  assert.equal(server.seen.responses.length, 2);
  assert.ok(!server.seen.responses[1].includes('"proof"'));
  assert.equal(server.seen.challenges, 2);
});

test('reconnect sends membership proof on the first attempt', async () => {
  const ctx = await setup();
  const server = serverOf(ctx.lib);
  await ctx.upstream.restore(server.metacom);
  const original = server.metacom.api.auth.authenticate;
  const entered = Promise.withResolvers();
  const reply = Promise.withResolvers();
  server.metacom.api.auth.authenticate = () => {
    entered.resolve();
    return reply.promise;
  };
  const pending = ctx.upstream.restore(server.metacom);
  await entered.promise;
  ctx.upstream.disconnect();
  assert.deepEqual(await pending, { state: 'closed', code: 'disconnected' });

  server.state.cache = ctx.lib.cache.createMembershipCache();
  server.metacom.api.auth.authenticate = original;
  const state = await ctx.upstream.restore(server.metacom);
  assert.equal(state.state, 'authenticated');
  assert.equal(server.seen.responses.length, 2);
  assert.ok(server.seen.responses[1].includes('"proof"'));
  reply.resolve({ sessionId: 'expired' });
  await new Promise(setImmediate);
  assert.deepEqual(ctx.upstream.state(), state);
});

test('a server that forgot the user gets one retry with a proof', async () => {
  const ctx = await setup();
  const server = serverOf(ctx.lib);
  await ctx.upstream.restore(server.metacom);
  server.state.cache = ctx.lib.cache.createMembershipCache();
  const state = await ctx.upstream.restore(server.metacom);
  assert.equal(state.state, 'authenticated');
  assert.equal(server.seen.challenges, 3);
  assert.ok(!server.seen.responses[1].includes('"proof"'));
  assert.ok(server.seen.responses[2].includes('"proof"'));
});

test('a warm node can reconnect when the full proof is too large', async () => {
  const { lib, identity } = await setup();
  const server = serverOf(lib);
  let useSmallProof = false;
  const upstream = lib.upstream.createUpstreamAuth({
    origin: ORIGIN,
    identity: {
      respond(challenge, expect, withProof) {
        if (useSmallProof && withProof) throw coded('auth/proof-size');
        return identity.respond(challenge, expect, withProof);
      },
    },
  });
  await upstream.restore(server.metacom);
  upstream.disconnect();
  useSmallProof = true;
  const state = await upstream.restore(server.metacom);
  assert.equal(state.state, 'authenticated');
  assert.equal(server.seen.responses.length, 2);
  assert.ok(!server.seen.responses[1].includes('"proof"'));
});

test('a server without authentication offers no upstream session', async () => {
  const ctx = await setup();
  const old = serverOf(ctx.lib, { old: true });
  const first = await ctx.upstream.restore(old.metacom);
  assert.equal(first.state, 'unsupported');
  assert.equal(ctx.reports.length, 0);
  assert.equal(old.seen.responses.length, 0);
});

test('restore reports refusal, timeout and recovery', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ctx = await setup({ deadline: 30 });
  const server = serverOf(ctx.lib);
  server.metacom.api.auth.authenticate = async () => {
    throw coded('auth/revoked');
  };
  const failed = await ctx.upstream.restore(server.metacom);
  assert.deepEqual(failed, { state: 'failed', code: 'auth/revoked' });
  assert.equal(ctx.reports.length, 1);
  const stalled = serverOf(ctx.lib, { hang: true });
  const challenged = Promise.withResolvers();
  const challenge = stalled.metacom.api.auth.challenge;
  stalled.metacom.api.auth.challenge = (args) => {
    challenged.resolve();
    return challenge(args);
  };
  const pending = ctx.upstream.restore(stalled.metacom);
  await challenged.promise;
  t.mock.timers.tick(30);
  const late = await pending;
  assert.deepEqual(late, { state: 'failed', code: 'auth/timeout' });
  const next = await ctx.upstream.restore(serverOf(ctx.lib).metacom);
  assert.equal(next.state, 'authenticated');
});

test('the worker refuses to sign for another origin', async () => {
  const ctx = await setup();
  const server = serverOf(ctx.lib, { origin: 'https://evil.example' });
  server.metacom.api.auth.challenge = async () => {
    const audience = await ctx.lib.auth.originAudience('https://evil.example');
    const made = await ctx.lib.auth.serverChallenge(
      audience,
      ctx.lib.ids.randomId(),
    );
    return { challenge: made.text };
  };
  const state = await ctx.upstream.restore(server.metacom);
  assert.deepEqual(state, { state: 'failed', code: 'auth/audience' });
  assert.equal(server.seen.responses.length, 0);
});

test('a server close event ends the session until restore', async () => {
  const ctx = await setup();
  const server = serverOf(ctx.lib);
  await ctx.upstream.restore(server.metacom);
  server.listeners.get('closed')({ reason: 'revoked' });
  ctx.upstream.disconnect();
  assert.deepEqual(ctx.upstream.state(), { state: 'closed', code: 'revoked' });
  const state = await ctx.upstream.restore(server.metacom);
  assert.equal(state.state, 'authenticated');
});

test('restores run one after another', async () => {
  const ctx = await setup();
  const server = serverOf(ctx.lib);
  const results = await Promise.all([
    ctx.upstream.restore(server.metacom),
    ctx.upstream.restore(server.metacom),
    ctx.upstream.restore(server.metacom),
  ]);
  assert.ok(results.every((item) => item.state === 'authenticated'));
  assert.equal(server.seen.responses.length, 3);
});

test('the tab only obtains peer responses for peer challenges', async () => {
  const ctx = await setup();
  const { lib } = ctx;
  const identity = await ctx.identity.api.identity();
  const audience = identity.deviceId;
  const binding = { local: 'sha-256 AA:BB', remote: 'sha-256 CC:DD' };
  const made = await lib.auth.createChallenge({
    role: 'peer',
    audience,
    binding,
  });
  const args = { challenge: made.text, purpose: 'peer' };
  const { response } = await ctx.identity.api.authenticate({
    ...args,
    expect: { audience, binding },
  });
  const { record } = await lib.auth.readResponse(response);
  assert.equal(record.role, 'peer');
  assert.equal(record.deviceId, identity.deviceId);
  const cache = lib.cache.createMembershipCache();
  const issued = { challenge: made.text, issuedAt: Date.now() };
  const done = await lib.auth.verifyResponse({ text: response, issued, cache });
  assert.equal(done.principal.role, 'peer');
  const bad = (extra) => ctx.identity.api.authenticate({ ...args, ...extra });
  await assert.rejects(bad({ purpose: 'server' }), { message: 'auth/purpose' });
  await assert.rejects(bad({ purpose: undefined }), {
    message: 'auth/purpose',
  });
  await assert.rejects(bad({ challenge: 7 }), {
    message: 'auth/challenge-shape',
  });
  await assert.rejects(bad({ expect: { role: 'server' } }), {
    message: 'auth/expect',
  });
  await assert.rejects(bad({ expect: { audience: 'f'.repeat(64) } }), {
    code: 'auth/audience',
  });
  await assert.rejects(bad({ expect: { binding: { conn: 'x' } } }), {
    code: 'auth/binding',
  });
  const forServer = await lib.auth.serverChallenge(
    audience,
    lib.ids.randomId(),
  );
  await assert.rejects(bad({ challenge: forServer.text }), {
    code: 'auth/role',
  });
  await assert.rejects(ctx.identity.api.authenticate(), {
    message: 'auth/purpose',
  });
});

test('peer signing is rate limited and exposes no key material', async () => {
  const ctx = await setup();
  const { lib } = ctx;
  const identity = await ctx.identity.api.identity();
  const made = await lib.auth.createChallenge({
    role: 'peer',
    audience: identity.deviceId,
    binding: { local: 'sha-256 AA', remote: 'sha-256 BB' },
  });
  const args = { challenge: made.text, purpose: 'peer' };
  let refused = 0;
  let text = '';
  for (let i = 0; i < 20; i++) {
    try {
      text += JSON.stringify(await ctx.identity.api.authenticate(args));
    } catch (error) {
      if (error.message === 'auth/rate') refused++;
    }
  }
  assert.equal(refused, 4);
  assert.ok(!text.includes('pkcs8'));
  assert.deepEqual(Object.keys(ctx.identity.api).sort(), [
    'authenticate',
    'capabilities',
    'identity',
    'membership',
    'ready',
    'reset',
    'state',
  ]);
});

test('a worker whose identity is not ready cannot answer', async () => {
  const lib = await load();
  const unavailable = lib.service.createIdentityService({
    createEnv: () => {
      throw coded('identity/unavailable');
    },
  });
  await assert.rejects(unavailable.respond('{}', { role: 'server' }), {
    message: 'identity/unavailable',
  });
  const upstream = lib.upstream.createUpstreamAuth({
    identity: unavailable,
    origin: ORIGIN,
  });
  const server = serverOf(lib);
  const state = await upstream.restore(server.metacom);
  assert.deepEqual(state, { state: 'failed', code: 'identity/unavailable' });
});

test('node trust rejects replay and non-admin replacement', async (t) => {
  const { generateKeys, exportKey, sign } = require('globalstorage');
  const { verifyNodeIdentity } = await import(STATIC + 'node-trust.js');
  const { storage } = await identityEnvironment();
  t.after(() => storage.close());
  const principal = { userId: 'user', deviceId: 'phone', sessionId: 'first' };
  const replica = crypto.randomUUID();
  let keys = await generateKeys('sign');
  let admin = 'phone';
  let review;
  let reply;
  let alter = (data) => data;
  const describe = async ({ endpoint, nonce }) => {
    const data = { endpoint, parent: null, replica, nonce, sessionId: 'first' };
    const publicKey = await exportKey(keys.publicKey, 'pem');
    const signature = await sign(
      keys.privateKey,
      'xxii:node:descriptor:1',
      data,
    );
    reply = { ...data, publicKey, signature };
    return alter(reply);
  };
  const identity = {
    api: { identity: async () => principal },
    useMembership: (fn) =>
      fn({ status: () => ({ mutable: true, state: { admin } }) }),
  };
  const options = {
    storage,
    identity,
    principal,
    endpoint: ORIGIN,
    client: { load: async () => {}, api: { nodeinfo: { describe } } },
    signal: new AbortController().signal,
    onReview: (value) => {
      review = value;
    },
  };
  const pinned = await verifyNodeIdentity(options);
  const old = reply;
  alter = () => old;
  await assert.rejects(verifyNodeIdentity(options), /Invalid authenticated/);
  alter = (data) => ({ ...data, sessionId: 'other' });
  await assert.rejects(verifyNodeIdentity(options), /Invalid authenticated/);
  alter = (data) => ({ ...data, replica: '-'.repeat(36) });
  await assert.rejects(verifyNodeIdentity(options), /Invalid authenticated/);
  alter = (data) => ({ ...data, replica: crypto.randomUUID() });
  await assert.rejects(verifyNodeIdentity(options), /Invalid signature/);
  alter = (data) => data;
  const original = keys;
  keys = await generateKeys('sign');
  await assert.rejects(verifyNodeIdentity(options), {
    code: 'node/identity-changed',
  });
  assert.equal(review.previous, pinned.fingerprint);
  admin = 'other';
  await assert.rejects(
    verifyNodeIdentity({ ...options, approval: review }),
    /managing device/,
  );
  keys = original;
  assert.deepEqual(await verifyNodeIdentity(options), pinned);
});
