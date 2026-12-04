'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/membership-build.js');

const STATIC = '../application/static/';
const FP = {
  a: 'sha-256 AA:AA:AA',
  b: 'sha-256 BB:BB:BB',
  m: 'sha-256 EE:EE:EE',
};

const codeOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

const load = async () => {
  const lib = await build.addStore(await build.load());
  lib.auth = await import(STATIC + 'auth.js');
  lib.cache = await import(STATIC + 'membership-cache.js');
  lib.peer = await import(STATIC + 'peer-auth.js');
  return lib;
};

const storeOf = async (lib, genesis) => {
  const backend = lib.store.createMemoryBackend();
  await lib.store.initStore({ backend, genesis });
  return lib.store.openStore({ backend });
};

const single = async (lib, label) => {
  const device = await build.deviceOf(lib, label, label);
  const recovery = await build.recoveryOf(lib, label + '-recovery');
  const genesis = await lib.records.createGenesis({
    device: device.body,
    signPrivate: device.keys.signPrivate,
    recovery: lib.keys.registrationOf(recovery.keys),
    created: build.created,
    nonce: (await build.seedOf(lib, label + '-nonce')).slice(0, 16),
  });
  const store = await storeOf(lib, genesis.text);
  return { device, genesis: genesis.text, store, userId: genesis.userId };
};

const proverOf = (lib, who, options = {}) => {
  const { device, genesis, store } = who;
  const calls = [];
  const authenticate = async ({ challenge, expect }) => {
    calls.push({ challenge, expect });
    if (options.failWith) throw new Error(options.failWith);
    const keys = { deviceId: device.deviceId, ...device.keys };
    const given = await lib.auth.answerChallenge({
      challenge,
      keys,
      descriptor: device.record,
      genesis: options.genesis ?? genesis,
      store: options.store ?? store,
      expect,
    });
    return { response: given.text };
  };
  return { authenticate, calls };
};

const fixed = (local, remote) => () => ({ local, remote });

const sessionOf = (lib, who, view, options = {}) => {
  const prover = proverOf(lib, who, options.prover);
  const peer = lib.peer.createPeerAuth({
    deviceId: who.device.deviceId,
    authenticate: prover.authenticate,
    fingerprints: view,
    cache: options.cache ?? lib.cache.createMembershipCache(),
    timeout: 5000,
    ...options.session,
  });
  return { peer, prover, who };
};

const wire = (responder) => ({
  exchange: (args) => responder.peer.exchange(args),
  finish: (args) => responder.peer.finish(args),
});

const pairOf = async (lib, options = {}) => {
  const ada = await single(lib, 'peer-ada');
  const bob = await single(lib, 'peer-bob');
  const views = options.views ?? {
    initiator: fixed(FP.a, FP.b),
    responder: fixed(FP.b, FP.a),
  };
  const initiator = sessionOf(lib, ada, views.initiator, options.initiator);
  const responder = sessionOf(lib, bob, views.responder, options.responder);
  return { ada, bob, initiator, responder, lib };
};

test('two devices authenticate each other over one link', async () => {
  const lib = await load();
  const { ada, bob, initiator, responder } = await pairOf(lib);
  const found = await initiator.peer.run(wire(responder));
  assert.equal(found.deviceId, bob.device.deviceId);
  assert.equal(found.userId, bob.userId);
  assert.equal(found.role, 'peer');
  assert.equal(initiator.peer.state, 'authenticated');
  assert.equal(responder.peer.state, 'authenticated');
  assert.equal(initiator.peer.principal.userId, bob.userId);
  assert.equal(responder.peer.principal.userId, ada.userId);
  assert.equal(responder.peer.principal.deviceId, ada.device.deviceId);
  const [first] = initiator.prover.calls;
  assert.deepEqual(first.expect.binding, { local: FP.b, remote: FP.a });
  assert.equal(first.expect.audience, bob.device.deviceId);
});

test('substituted signaling fingerprints break the binding', async () => {
  const lib = await load();
  const relayed = {
    initiator: fixed(FP.a, FP.m),
    responder: fixed(FP.b, FP.m),
  };
  const first = await pairOf(lib, { views: relayed });
  const code = await codeOf(first.initiator.peer.run(wire(first.responder)));
  assert.equal(code, 'auth/binding');
  assert.equal(first.initiator.peer.state, 'failed');
  assert.equal(first.responder.peer.state, 'failed');
  const oneSided = {
    initiator: fixed(FP.a, FP.b),
    responder: fixed(FP.b, FP.m),
  };
  const second = await pairOf(lib, { views: oneSided });
  const result = second.initiator.peer.run(wire(second.responder));
  assert.equal(await codeOf(result), 'auth/binding');
  assert.equal(second.initiator.peer.principal, null);
});

test('a missing fingerprint fails before anything is signed', async () => {
  const lib = await load();
  const views = { initiator: () => null, responder: fixed(FP.b, FP.a) };
  const ctx = await pairOf(lib, { views });
  const result = ctx.initiator.peer.run(wire(ctx.responder));
  assert.equal(await codeOf(result), 'peer/fingerprint');
  assert.equal(ctx.initiator.prover.calls.length, 0);
  assert.equal(ctx.responder.prover.calls.length, 0);
});

test('a replayed response is refused on a new link', async () => {
  const lib = await load();
  const first = await pairOf(lib);
  let seen = '';
  const spy = {
    exchange: async (args) => {
      const reply = await first.responder.peer.exchange(args);
      seen = reply.response;
      return reply;
    },
    finish: (args) => first.responder.peer.finish(args),
  };
  await first.initiator.peer.run(spy);
  const second = await pairOf(lib);
  const replay = {
    exchange: async (args) => {
      const reply = await second.responder.peer.exchange(args);
      return { ...reply, response: seen };
    },
    finish: (args) => second.responder.peer.finish(args),
  };
  const result = second.initiator.peer.run(replay);
  assert.equal(await codeOf(result), 'auth/challenge');
  assert.equal(second.initiator.peer.state, 'failed');
});

test('a finished link refuses a repeated finish and exchange', async () => {
  const lib = await load();
  const ctx = await pairOf(lib);
  let finishArgs = null;
  const remote = {
    exchange: (args) => ctx.responder.peer.exchange(args),
    finish: (args) => {
      finishArgs = args;
      return ctx.responder.peer.finish(args);
    },
  };
  await ctx.initiator.peer.run(remote);
  assert.equal(
    await codeOf(ctx.responder.peer.finish(finishArgs)),
    'peer/state',
  );
  const again = ctx.responder.peer.exchange({ challenge: 'x' });
  assert.equal(await codeOf(again), 'peer/state');
  assert.equal(ctx.responder.peer.state, 'authenticated');
});

test('a response from another device than the asker fails', async () => {
  const lib = await load();
  const ctx = await pairOf(lib);
  const eve = await single(lib, 'peer-eve');
  const stranger = sessionOf(lib, eve, fixed(FP.a, FP.b));
  let issued = '';
  const spy = {
    exchange: async (args) => {
      const reply = await ctx.responder.peer.exchange(args);
      issued = reply.challenge;
      return reply;
    },
    finish: async () => {
      const { response } = await stranger.prover.authenticate({
        challenge: issued,
        expect: {},
      });
      return ctx.responder.peer.finish({ response });
    },
  };
  const result = ctx.initiator.peer.run(spy);
  assert.equal(await codeOf(result), 'auth/audience');
  assert.equal(ctx.responder.peer.state, 'failed');
});

test('a challenge for another audience is not answered', async () => {
  const lib = await load();
  const ctx = await pairOf(lib);
  const carol = await single(lib, 'peer-carol');
  const other = await lib.auth.createChallenge({
    role: 'peer',
    audience: carol.device.deviceId,
    binding: { local: FP.b, remote: FP.a },
  });
  const remote = {
    exchange: async (args) => {
      const reply = await ctx.responder.peer.exchange(args);
      return { ...reply, challenge: other.text };
    },
    finish: (args) => ctx.responder.peer.finish(args),
  };
  const result = ctx.initiator.peer.run(remote);
  assert.equal(await codeOf(result), 'auth/audience');
  assert.equal(ctx.initiator.peer.state, 'failed');
});

test('a device missing from its own membership cannot answer', async () => {
  const lib = await load();
  const ctx = await pairOf(lib);
  const { w } = await build.chain(lib);
  const stranger = {
    device: w.devices.n,
    genesis: w.genesis.text,
    store: await storeOf(lib, w.genesis.text),
    userId: w.genesis.userId,
  };
  const outsider = sessionOf(lib, stranger, fixed(FP.a, FP.b));
  const result = outsider.peer.run(wire(ctx.responder));
  assert.equal(await codeOf(result), 'auth/not-member');
  assert.equal(outsider.peer.state, 'failed');
});

test('a revoked device is refused by a verifier that knows it', async () => {
  const lib = await load();
  const chain = await build.chain(lib);
  const { w, events } = chain;
  const full = await storeOf(lib, w.genesis.text);
  for (const text of events) await full.submit(text);
  const early = await storeOf(lib, w.genesis.text);
  for (const text of events.slice(0, 2)) await early.submit(text);
  const { b, c } = w.devices;
  const user = (device, store) => ({
    device,
    genesis: w.genesis.text,
    store,
    userId: w.genesis.userId,
  });
  const bob = await single(lib, 'peer-bob');
  const cache = lib.cache.createMembershipCache();
  const views = { initiator: fixed(FP.a, FP.b), responder: fixed(FP.b, FP.a) };
  const warm = sessionOf(lib, bob, views.responder, { cache });
  const known = sessionOf(lib, user(b, full), views.initiator);
  await known.peer.run(wire(warm));
  assert.ok(cache.has(w.genesis.userId));
  const cold = sessionOf(lib, bob, views.responder, { cache });
  const stale = sessionOf(lib, user(c, early), views.initiator);
  const result = stale.peer.run(wire(cold));
  assert.equal(await codeOf(result), 'auth/revoked');
  assert.equal(cold.peer.state, 'failed');
});

test('the expected device and user are enforced on both sides', async () => {
  const lib = await load();
  const wrong = 'f'.repeat(64);
  const first = await pairOf(lib);
  const known = { deviceId: first.bob.device.deviceId };
  first.initiator.peer.reset();
  const ok = await pairOf(lib, {
    initiator: { session: { expected: async () => known } },
  });
  await ok.initiator.peer.run(wire(ok.responder));
  const device = await pairOf(lib, {
    initiator: { session: { expected: () => ({ deviceId: wrong }) } },
  });
  const code = await codeOf(device.initiator.peer.run(wire(device.responder)));
  assert.equal(code, 'peer/device');
  const user = await pairOf(lib, {
    responder: { session: { expected: () => ({ userId: wrong }) } },
  });
  const other = await codeOf(user.initiator.peer.run(wire(user.responder)));
  assert.equal(other, 'peer/user');
  assert.equal(user.responder.peer.state, 'failed');
});

test('a silent remote times out and late answers are ignored', async () => {
  const lib = await load();
  const ctx = await pairOf(lib, { initiator: { session: { timeout: 40 } } });
  let release = null;
  const silent = {
    exchange: () => new Promise((resolve) => (release = resolve)),
    finish: async () => ({ ok: true }),
  };
  const result = ctx.initiator.peer.run(silent);
  assert.equal(await codeOf(result), 'peer/timeout');
  assert.equal(ctx.initiator.peer.state, 'failed');
  const late = await ctx.responder.peer.exchange({
    challenge: (
      await lib.auth.createChallenge({
        role: 'peer',
        audience: ctx.ada.device.deviceId,
        binding: { local: FP.a, remote: FP.b },
      })
    ).text,
  });
  release(late);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(ctx.initiator.peer.state, 'failed');
  assert.equal(ctx.initiator.peer.principal, null);
});

test('a responder that is never finished expires its challenge', async () => {
  const lib = await load();
  const ctx = await pairOf(lib, { responder: { session: { timeout: 30 } } });
  const challenge = await lib.auth.createChallenge({
    role: 'peer',
    audience: ctx.ada.device.deviceId,
    binding: { local: FP.a, remote: FP.b },
  });
  await ctx.responder.peer.exchange({ challenge: challenge.text });
  assert.equal(ctx.responder.peer.state, 'challenged');
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(ctx.responder.peer.state, 'failed');
  const code = await codeOf(ctx.responder.peer.finish({ response: 'x' }));
  assert.equal(code, 'peer/state');
});

test('reset allows a new handshake and bounds the attempts', async () => {
  const lib = await load();
  const ctx = await pairOf(lib, { responder: { session: { attempts: 2 } } });
  await ctx.initiator.peer.run(wire(ctx.responder));
  ctx.initiator.peer.reset();
  ctx.responder.peer.reset();
  assert.equal(ctx.responder.peer.state, 'idle');
  assert.equal(ctx.responder.peer.principal, null);
  await ctx.initiator.peer.run(wire(ctx.responder));
  const again = ctx.responder.peer;
  assert.equal(again.state, 'authenticated');
  const bad = await pairOf(lib, { responder: { session: { attempts: 1 } } });
  const wrongBinding = { local: FP.m, remote: FP.a };
  const challenge = await lib.auth.createChallenge({
    role: 'peer',
    audience: bad.ada.device.deviceId,
    binding: wrongBinding,
  });
  const first = bad.responder.peer.exchange({ challenge: challenge.text });
  assert.equal(await codeOf(first), 'auth/binding');
  const second = bad.responder.peer.exchange({ challenge: challenge.text });
  assert.equal(await codeOf(second), 'peer/state');
  bad.responder.peer.reset();
  const third = bad.responder.peer.exchange({ challenge: challenge.text });
  assert.equal(await codeOf(third), 'auth/binding');
});

test('a reset during a handshake discards its result', async () => {
  const lib = await load();
  const ctx = await pairOf(lib);
  const gate = { open: null };
  const slow = {
    exchange: (args) => ctx.responder.peer.exchange(args),
    finish: async (args) => {
      await new Promise((resolve) => (gate.open = resolve));
      return ctx.responder.peer.finish(args);
    },
  };
  const running = ctx.initiator.peer.run(slow);
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  while (gate.open === null) {
    await tick();
  }
  ctx.initiator.peer.reset();
  gate.open();
  assert.equal(await codeOf(running), 'peer/closed');
  assert.equal(ctx.initiator.peer.state, 'idle');
  assert.equal(ctx.initiator.peer.principal, null);
});

test('oversized or malformed messages are refused unread', async () => {
  const lib = await load();
  const ctx = await pairOf(lib);
  const { peer } = ctx.responder;
  const long = 'x'.repeat(lib.auth.CHALLENGE_MAX_BYTES + 1);
  assert.equal(
    await codeOf(peer.exchange({ challenge: long })),
    'peer/challenge',
  );
  assert.equal(ctx.responder.prover.calls.length, 0);
  const other = await pairOf(lib);
  const malformed = other.responder.peer.exchange({ challenge: '{}' });
  assert.equal(await codeOf(malformed), 'auth/challenge-shape');
  const empty = await pairOf(lib);
  assert.equal(await codeOf(empty.responder.peer.exchange()), 'peer/challenge');
  const server = await lib.auth.createChallenge({
    role: 'server',
    audience: 'a'.repeat(64),
    binding: { conn: 'A'.repeat(22) },
  });
  const wrongRole = await pairOf(lib);
  const role = wrongRole.responder.peer.exchange({ challenge: server.text });
  assert.equal(await codeOf(role), 'auth/role');
});

test('a worker failure ends the handshake closed', async () => {
  const lib = await load();
  const ctx = await pairOf(lib, {
    responder: { prover: { failWith: 'identity/off' } },
  });
  const result = ctx.initiator.peer.run(wire(ctx.responder));
  assert.equal(await codeOf(result), 'identity/off');
  assert.equal(ctx.initiator.peer.state, 'failed');
  assert.equal(ctx.responder.peer.state, 'failed');
});
