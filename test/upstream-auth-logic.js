'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHmac, randomBytes } = require('node:crypto');

const { identityEnvironment } = require('./fixtures/storage.js');

const STATIC = '../application/static/';
const ORIGIN = 'https://chat.example';

const supported = async () => ({ supported: true, suite: 'x', missing: [] });

const load = async () => ({
  service: await import(`${STATIC}identity.js`),
  upstream: await import(`${STATIC}upstream-auth.js`),
  auth: await import(`${STATIC}auth.js`),
  list: await import(`${STATIC}account-list.js`),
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

const sessionOf = () => {
  const secret = randomBytes(32);
  const asked = [];
  const exportBinding = async (label, context) => {
    asked.push({ label, context: Buffer.from(context).toString() });
    const mac = createHmac('sha256', secret).update(`${label}\0`);
    return new Uint8Array(mac.update(context).digest());
  };
  return { exportBinding, asked };
};

const serverOf = (lib, options = {}) => {
  const { origin = ORIGIN } = options;
  const table = lib.auth.createChallengeTable();
  const state = { accounts: new Map() };
  const lookup = async (userId, events) => {
    const known = state.accounts.get(userId);
    if (known !== undefined) return known;
    if (events === null) return null;
    const found = await lib.list.replay(events);
    state.accounts.set(userId, found);
    return found;
  };
  const owner = {};
  const session = options.session ?? sessionOf();
  const seen = { challenges: 0, responses: [], loads: [], principals: [] };
  const listeners = new Map();
  const api = {
    challenge: async (args) => {
      seen.challenges++;
      if (options.hang) return new Promise(() => {});
      const audience = await lib.auth.originAudience(args.origin ?? origin);
      const made = await lib.auth.serverChallenge(audience);
      table.issue(owner, made);
      return { challenge: made.text, ttl: 30000 };
    },
    authenticate: async ({ response }) => {
      seen.responses.push(response);
      const { record } = await lib.auth.readResponse(response);
      const issued = table.take(owner, record.challenge);
      const audience = await lib.auth.originAudience(origin);
      const context = lib.auth.channelContext(record.challenge);
      const label = lib.auth.AUTH_CHANNEL;
      const channel = await session.exportBinding(label, context);
      const expect = lib.auth.serverExpect(audience, channel);
      const done = await lib.auth.verifyResponse({
        text: response,
        issued,
        lookup,
        expect,
      });
      seen.principals.push(done.principal);
      return done.principal;
    },
    on: (name, listener) => listeners.set(name, listener),
  };
  const load = async (...units) => seen.loads.push(units);
  const metacom = {
    load,
    api: options.old ? {} : { auth: api },
    exportBinding: (options.client ?? session).exportBinding,
  };
  return { metacom, seen, listeners, state, session };
};

const admit = async (lib, identity, server) => {
  const texts = await identity.useAccount(async (store) => store.texts());
  const state = await lib.list.replay(texts);
  server.state.accounts.set(state.userId, state);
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
  assert.equal(server.seen.challenges, 2);
  assert.ok(!server.seen.responses[0].includes('"events"'));
  assert.ok(server.seen.responses[1].includes('"events"'));
  assert.deepEqual(ctx.upstream.state(), state);
  assert.equal(ctx.reports.length, 0);
});

test('a known account signs in without events', async () => {
  const ctx = await setup();
  const server = serverOf(ctx.lib);
  const first = await ctx.upstream.restore(server.metacom);
  const again = await ctx.upstream.restore(server.metacom);
  assert.equal(again.state, 'authenticated');
  assert.notEqual(again.sessionId, first.sessionId);
  assert.equal(server.seen.responses.length, 3);
  assert.ok(!server.seen.responses[2].includes('"events"'));
  assert.equal(server.seen.challenges, 3);
});

test('a server that forgot the account gets events once', async () => {
  const ctx = await setup();
  const server = serverOf(ctx.lib);
  await ctx.upstream.restore(server.metacom);
  server.state.accounts.clear();
  const state = await ctx.upstream.restore(server.metacom);
  assert.equal(state.state, 'authenticated');
  assert.equal(server.seen.challenges, 4);
  assert.ok(!server.seen.responses[2].includes('"events"'));
  assert.ok(server.seen.responses[3].includes('"events"'));
});

test('an unknown account that is refused again stops', async () => {
  const ctx = await setup();
  const server = serverOf(ctx.lib);
  const refuse = async () => {
    throw coded('auth/unknown-user');
  };
  server.metacom.api.auth.authenticate = refuse;
  const state = await ctx.upstream.restore(server.metacom);
  assert.equal(state.state, 'failed');
  assert.equal(state.code, 'auth/unknown-user');
  assert.equal(server.seen.challenges, 2);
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
    const made = await ctx.lib.auth.serverChallenge(audience);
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
  await admit(ctx.lib, ctx.identity, server);
  const results = await Promise.all([
    ctx.upstream.restore(server.metacom),
    ctx.upstream.restore(server.metacom),
    ctx.upstream.restore(server.metacom),
  ]);
  assert.ok(results.every((item) => item.state === 'authenticated'));
  assert.equal(server.seen.responses.length, 3);
});

test('the tab gets no challenge answered by the worker key', async () => {
  const ctx = await setup();
  const { lib } = ctx;
  const { b64u, utf8 } = await import(`${STATIC}canonical.js`);
  const made = await lib.auth.serverChallenge(
    await lib.auth.originAudience(ORIGIN),
  );
  const data = b64u(utf8(made.text));
  await assert.rejects(ctx.identity.api.sign({ data }), {
    code: 'identity/sign-input',
  });
  assert.deepEqual(Object.keys(ctx.identity.api).sort(), [
    'capabilities',
    'credential',
    'identity',
    'membership',
    'ready',
    'reset',
    'sign',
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
  const request = {
    challenge: '{}',
    expect: { role: 'server' },
    channel: new Uint8Array(32),
  };
  await assert.rejects(unavailable.respond(request), {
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
  const { verifyNodeIdentity } = await import(`${STATIC}node-trust.js`);
  const { storage } = await identityEnvironment();
  t.after(() => storage.close());
  const principal = { userId: 'user', deviceId: 'phone', sessionId: 'first' };
  const replica = crypto.randomUUID();
  let keys = await generateKeys('sign');
  let session = '';
  let admin = 'phone';
  let review;
  let reply;
  let alter = (data) => data;
  const fingerprintOf = async (key) => {
    const der = await crypto.subtle.exportKey('spki', key);
    const hash = await crypto.subtle.digest('SHA-256', der);
    const hex = Buffer.from(hash).toString('hex');
    return `sha-256:${hex}`;
  };
  const describe = async ({ endpoint, nonce }) => {
    const data = { endpoint, replica, nonce, sessionId: 'first' };
    const publicKey = await exportKey(keys.publicKey, 'pem');
    session = await fingerprintOf(keys.publicKey);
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
    useAccount: (fn) => fn({ state: () => ({ admin }) }),
  };
  const client = {
    load: async () => {},
    api: { nodeinfo: { describe } },
    get protection() {
      return { endpoint: { peer: { fingerprint: session } } };
    },
  };
  const options = {
    storage,
    identity,
    principal,
    endpoint: ORIGIN,
    client,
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

test('a sign-in names the account it was judged for', async () => {
  const { lib, identity } = await setup();
  const server = serverOf(lib);
  await admit(lib, identity, server);
  const own = await identity.api.identity();
  const asked = [];
  const upstream = lib.upstream.createUpstreamAuth({
    origin: ORIGIN,
    identity: {
      respond(request) {
        asked.push(request.judged);
        return identity.respond(request);
      },
    },
  });
  const wrong = await upstream.restore(server.metacom, 'someone-else');
  assert.deepEqual(wrong, { state: 'failed', code: 'identity/changed' });
  assert.equal(server.seen.responses.length, 0);
  const right = await upstream.restore(server.metacom, own.userId);
  assert.equal(right.state, 'authenticated');
  assert.deepEqual(asked, ['someone-else', own.userId]);
  assert.equal(server.seen.responses.length, 1);
});

test('the response is bound to the session of its own link', async () => {
  const ctx = await setup();
  const server = serverOf(ctx.lib);
  await admit(ctx.lib, ctx.identity, server);
  const challenges = [];
  const issue = server.metacom.api.auth.challenge;
  server.metacom.api.auth.challenge = async (args) => {
    const issued = await issue(args);
    challenges.push(await ctx.lib.auth.readChallenge(issued.challenge));
    return issued;
  };
  const state = await ctx.upstream.restore(server.metacom);
  assert.equal(state.state, 'authenticated');
  const [read] = challenges;
  const label = 'xxii/v1/auth-channel';
  const asked = { label, context: read.challengeId };
  assert.deepEqual(server.session.asked, [asked, asked]);
  const { channel } = JSON.parse(server.seen.responses[0]);
  const bound = await server.session.exportBinding(
    label,
    new TextEncoder().encode(read.challengeId),
  );
  const { b64u } = await import(`${STATIC}canonical.js`);
  assert.equal(channel, b64u(bound));
});

test('a link without a session signs nothing', async () => {
  const ctx = await setup();
  const signed = [];
  const upstream = ctx.lib.upstream.createUpstreamAuth({
    origin: ORIGIN,
    identity: {
      respond(request) {
        signed.push(request);
        return ctx.identity.respond(request);
      },
    },
  });
  const refuse = async () => {
    throw Object.assign(new Error('No session'), { code: 'EPROTECTION' });
  };
  const server = serverOf(ctx.lib, { client: { exportBinding: refuse } });
  const state = await upstream.restore(server.metacom);
  assert.deepEqual(state, { state: 'failed', code: 'auth/session' });
  assert.equal(server.seen.challenges, 1);
  assert.equal(server.seen.responses.length, 0);
  assert.deepEqual(signed, []);
  const missing = serverOf(ctx.lib, { client: {} });
  const old = await upstream.restore(missing.metacom);
  assert.deepEqual(old, { state: 'failed', code: 'auth/session' });
  assert.deepEqual(signed, []);
});

test('a relay cannot pass on a response bound to its own link', async () => {
  const ctx = await setup();
  const relay = sessionOf();
  const server = serverOf(ctx.lib, { client: relay });
  const state = await ctx.upstream.restore(server.metacom);
  assert.deepEqual(state, { state: 'failed', code: 'auth/binding' });
  assert.equal(server.seen.responses.length, 1);
  assert.equal(server.seen.principals.length, 0);
});

test('an identity answers only with a 32-byte channel', async () => {
  const ctx = await setup();
  const made = await ctx.lib.auth.serverChallenge(
    await ctx.lib.auth.originAudience(ORIGIN),
  );
  const expect = { role: 'server' };
  for (const channel of [undefined, new Uint8Array(16), 'x'.repeat(43)]) {
    const request = { challenge: made.text, expect, channel };
    await assert.rejects(ctx.identity.respond(request), {
      code: 'auth/binding',
    });
  }
  const channel = new Uint8Array(32).fill(5);
  const given = await ctx.identity.respond({
    challenge: made.text,
    expect,
    channel,
  });
  const { b64u } = await import(`${STATIC}canonical.js`);
  assert.equal(JSON.parse(given.text).channel, b64u(channel));
});
