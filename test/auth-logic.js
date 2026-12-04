'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/membership-build.js');

const STATIC = '../application/static/';
const NOW = 1700000100000;
const ORIGIN = 'https://chat.example';

const codeOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

const codeOfSync = (task) => {
  try {
    task();
  } catch (error) {
    return error.code;
  }
  return '';
};

const load = async () => {
  const lib = await build.addStore(await build.load());
  lib.auth = await import(STATIC + 'auth.js');
  lib.cache = await import(STATIC + 'membership-cache.js');
  return lib;
};

const stores = async (lib, w, events, count) => {
  const backend = lib.store.createMemoryBackend();
  await lib.store.initStore({ backend, genesis: w.genesis.text });
  const store = await lib.store.openStore({ backend });
  for (const text of events.slice(0, count)) await store.submit(text);
  return store;
};

const setup = async () => {
  const lib = await load();
  const chain = await build.chain(lib);
  const { w, events } = chain;
  const full = await stores(lib, w, events, events.length);
  const early = await stores(lib, w, events, 2);
  const audience = await lib.auth.originAudience(ORIGIN);
  const conn = lib.canonical.b64u(new Uint8Array(16).fill(7));
  const binding = { conn };
  return { lib, ...chain, full, early, audience, binding };
};

const challengeOf = (ctx, extra = {}) =>
  ctx.lib.auth.createChallenge({
    role: 'server',
    audience: ctx.audience,
    binding: ctx.binding,
    ...extra,
  });

const answer = async (ctx, device, store, read, extra = {}) => {
  const { auth } = ctx.lib;
  const keys = { deviceId: device.deviceId, ...device.keys };
  return auth.answerChallenge({
    challenge: read.text,
    keys,
    descriptor: device.record,
    genesis: ctx.w.genesis.text,
    store,
    ...extra,
  });
};

const verify = (ctx, text, read, extra = {}) => {
  const cache = extra.cache ?? ctx.cache;
  const issued = { challenge: read.text, issuedAt: NOW };
  const { expect = { audience: ctx.audience, binding: ctx.binding } } = extra;
  const now = extra.now ?? NOW + 100;
  return ctx.lib.auth.verifyResponse({ text, issued, cache, now, expect });
};

const run = async (ctx, device, store, extra = {}) => {
  const read = await challengeOf(ctx);
  const given = await answer(ctx, device, store, read);
  ctx.cache ??= ctx.lib.cache.createMembershipCache();
  return verify(ctx, given.text, read, extra);
};

const fresh = (ctx) => {
  ctx.cache = ctx.lib.cache.createMembershipCache();
  return ctx;
};

const forged = async (ctx, read, fields, signer) => {
  const { devices } = ctx.w;
  const base = {
    challenge: read.text,
    userId: ctx.w.genesis.userId,
    deviceId: devices.b.deviceId,
    descriptor: devices.b.record,
    head: ctx.full.head ?? ctx.state.head,
    gen: 0,
    seq: ctx.state.seq,
    signPrivate: devices.b.keys.signPrivate,
  };
  const options = { ...base, ...fields };
  if (signer) options.signPrivate = signer.keys.signPrivate;
  return ctx.lib.auth.createResponse(options);
};

const raw = async (ctx, device, given, fields) => {
  const { suite, canonical, auth } = ctx.lib;
  const body = { ...JSON.parse(given.text), ...fields };
  delete body.sig;
  const signature = await suite.sign(
    device.keys.signPrivate,
    'auth',
    body,
    auth.RESPONSE_MAX_BYTES,
  );
  return canonical.canonicalText({ ...body, sig: canonical.b64u(signature) });
};

test('a member device authenticates with its membership proof', async () => {
  const ctx = fresh(await setup());
  const { b } = ctx.w.devices;
  const { principal, learned } = await run(ctx, b, ctx.full);
  assert.equal(learned, true);
  assert.equal(principal.userId, ctx.w.genesis.userId);
  assert.equal(principal.deviceId, b.deviceId);
  assert.equal(principal.admin, true);
  assert.equal(principal.stale, false);
  assert.equal(principal.conflict, null);
  assert.equal(principal.role, 'client');
  assert.equal(principal.head, ctx.state.head);
  assert.equal(principal.currentHead, ctx.state.head);
  assert.equal(principal.kind, 'mobile');
  const reduced = ctx.lib.records.INTERACTIVE_PERMS.filter(
    (perm) => perm !== 'read-direct',
  );
  assert.deepEqual(principal.perms, reduced);
  assert.equal(principal.sessionId.length, 22);
});

test('the same device authenticates again without a proof', async () => {
  const ctx = fresh(await setup());
  const { b } = ctx.w.devices;
  await run(ctx, b, ctx.full);
  const read = await challengeOf(ctx);
  const given = await answer(ctx, b, ctx.full, read, { withProof: false });
  assert.ok(!given.text.includes('"proof"'));
  const { principal, learned } = await verify(ctx, given.text, read);
  assert.equal(learned, false);
  assert.equal(principal.deviceId, b.deviceId);
  const other = fresh(await setup());
  const read2 = await challengeOf(other);
  const text = (await answer(other, b, other.full, read2, { withProof: false }))
    .text;
  assert.equal(await codeOf(verify(other, text, read2)), 'auth/unknown-user');
});

test('challenges carry role, audience, binding and a short ttl', async () => {
  const ctx = await setup();
  const { auth } = ctx.lib;
  const read = await challengeOf(ctx);
  const { challenge } = read;
  assert.equal(challenge.v, 1);
  assert.equal(challenge.protocol, 1);
  assert.equal(challenge.suite, 'xxii-md-v1');
  assert.equal(challenge.role, 'server');
  assert.equal(challenge.audience, ctx.audience);
  assert.deepEqual(challenge.binding, ctx.binding);
  assert.equal(challenge.nonce.length, 43);
  assert.ok(challenge.ttl <= 30000);
  const other = await challengeOf(ctx);
  assert.notEqual(other.challenge.nonce, challenge.nonce);
  assert.notEqual(other.challenge.id, challenge.id);
  assert.notEqual(other.challengeId, read.challengeId);
  assert.equal(read.text.length <= auth.CHALLENGE_MAX_BYTES, true);
  assert.equal(await codeOf(challengeOf(ctx, { ttl: 30001 })), 'auth/ttl');
  assert.equal(await codeOf(challengeOf(ctx, { ttl: 0 })), 'auth/ttl');
  assert.equal(await codeOf(challengeOf(ctx, { role: 'x' })), 'auth/role');
  const rtc = { local: 'sha-256 AA:BB', remote: 'sha-256 CC:DD' };
  const peer = await challengeOf(ctx, { role: 'peer', binding: rtc });
  assert.deepEqual(peer.challenge.binding, rtc);
  assert.equal(
    await codeOf(challengeOf(ctx, { binding: { conn: 'short' } })),
    'auth/binding',
  );
  assert.equal(
    await codeOf(challengeOf(ctx, { binding: { local: 'x<>', remote: 'y' } })),
    'auth/binding',
  );
  assert.equal(await auth.originAudience(ORIGIN), ctx.audience);
  assert.notEqual(await auth.originAudience('https://other'), ctx.audience);
  assert.equal(await codeOf(auth.originAudience('')), 'auth/audience');
});

test('a peer challenge is answered with the peer role', async () => {
  const ctx = fresh(await setup());
  const { b } = ctx.w.devices;
  const rtc = { local: 'sha-256 AA:BB', remote: 'sha-256 CC:DD' };
  const read = await challengeOf(ctx, { role: 'peer', binding: rtc });
  const given = await answer(ctx, b, ctx.full, read);
  const expect = { role: 'peer', audience: ctx.audience, binding: rtc };
  const { principal } = await verify(ctx, given.text, read, { expect });
  assert.equal(principal.role, 'peer');
  const mirrored = { local: rtc.remote, remote: rtc.local };
  const swapped = { expect: { ...expect, binding: mirrored } };
  assert.equal(
    await codeOf(verify(ctx, given.text, read, swapped)),
    'auth/binding',
  );
});

test('forged identities do not authenticate', async () => {
  const ctx = fresh(await setup());
  const { a, b, n } = ctx.w.devices;
  const read = await challengeOf(ctx);
  const withProof = await answer(ctx, b, ctx.full, read);
  const proof = JSON.parse(withProof.text).proof;
  const stolen = await forged(ctx, read, { proof }, a);
  assert.equal(await codeOf(verify(ctx, stolen.text, read)), 'auth/signature');
  const wrongId = await forged(ctx, read, { deviceId: a.deviceId, proof });
  assert.equal(await codeOf(verify(ctx, wrongId.text, read)), 'auth/device');
  const mine = await forged(ctx, read, { proof }, n);
  assert.equal(await codeOf(verify(ctx, mine.text, read)), 'auth/signature');
  const otherUser = 'f'.repeat(64);
  const user = await forged(ctx, read, { userId: otherUser, proof });
  assert.equal(await codeOf(verify(ctx, user.text, read)), 'auth/user');
  const outsider = await forged(
    ctx,
    read,
    {
      deviceId: n.deviceId,
      descriptor: n.record,
      proof,
      signPrivate: n.keys.signPrivate,
    },
    n,
  );
  assert.equal(await codeOf(verify(ctx, outsider.text, read)), 'auth/inactive');
  assert.equal(ctx.cache.size(), 1);
});

test('a descriptor that differs from the membership is rejected', async () => {
  const ctx = fresh(await setup());
  const { b } = ctx.w.devices;
  const read = await challengeOf(ctx);
  const given = await answer(ctx, b, ctx.full, read);
  const parsed = JSON.parse(given.text);
  const renamed = { ...b.body, name: 'Evil twin' };
  const signed = await ctx.lib.records.signDescriptor(
    renamed,
    b.keys.signPrivate,
  );
  const proof = parsed.proof;
  const resigned = await forged(ctx, read, { descriptor: signed, proof });
  assert.equal(
    await codeOf(verify(ctx, resigned.text, read)),
    'auth/descriptor',
  );
  const torn = { ...b.record, name: 'Evil twin' };
  const edited = await forged(ctx, read, { descriptor: torn, proof });
  assert.equal(
    await codeOf(verify(ctx, edited.text, read)),
    'descriptor/signature',
  );
  const kind = await forged(ctx, read, {
    descriptor: { ...b.record, kind: 'laptop' },
    proof,
  });
  assert.match(await codeOf(verify(ctx, kind.text, read)), /^descriptor\//);
});

test('a challenge answers once, for its owner, before it expires', async () => {
  const ctx = await setup();
  const { auth } = ctx.lib;
  const clock = NOW;
  const table = auth.createChallengeTable({ now: () => clock });
  const owner = {};
  const stranger = {};
  const read = await challengeOf(ctx);
  table.issue(owner, read);
  assert.equal(table.count(owner), 1);
  assert.equal(
    codeOfSync(() => table.take(stranger, read.challengeId)),
    'auth/challenge',
  );
  const issued = table.take(owner, read.challengeId);
  assert.equal(issued.issuedAt, NOW);
  assert.equal(
    codeOfSync(() => table.take(owner, read.challengeId)),
    'auth/challenge',
  );
  assert.equal(table.size(), 0);
  const cache = ctx.lib.cache.createMembershipCache();
  const given = await answer(ctx, ctx.w.devices.b, ctx.full, read);
  const late = clock + 30001;
  const options = { text: given.text, issued, cache, now: late };
  assert.equal(await codeOf(auth.verifyResponse(options)), 'auth/expired');
  const early = { ...options, now: clock + 30000 };
  const result = await auth.verifyResponse({ ...early, expect: {} });
  assert.equal(result.principal.deviceId, ctx.w.devices.b.deviceId);
});

test('the challenge table bounds, expires and drops challenges', async () => {
  const ctx = await setup();
  let clock = NOW;
  const table = ctx.lib.auth.createChallengeTable({
    perOwner: 2,
    total: 3,
    now: () => clock,
  });
  const one = {};
  const two = {};
  const issue = async (owner) => table.issue(owner, await challengeOf(ctx));
  await issue(one);
  await issue(one);
  assert.equal(await codeOf(issue(one)), 'auth/too-many');
  await issue(two);
  assert.equal(table.size(), 3);
  const three = {};
  assert.equal(await codeOf(issue(three)), 'auth/busy');
  clock += 30001;
  await issue(three);
  assert.equal(table.size(), 1);
  assert.equal(table.count(one), 0);
  table.drop(three);
  assert.equal(table.size(), 0);
  table.drop(three);
});

test('wrong audience or binding is refused on both sides', async () => {
  const ctx = fresh(await setup());
  const { b } = ctx.w.devices;
  const read = await challengeOf(ctx);
  const other = await ctx.lib.auth.originAudience('https://evil.example');
  const audience = { expect: { audience: other } };
  const wrongAudience = answer(ctx, b, ctx.full, read, audience);
  assert.equal(await codeOf(wrongAudience), 'auth/audience');
  const moved = { conn: ctx.lib.canonical.b64u(new Uint8Array(16).fill(9)) };
  const wrongBinding = answer(ctx, b, ctx.full, read, {
    expect: { binding: moved },
  });
  assert.equal(await codeOf(wrongBinding), 'auth/binding');
  const wrongRole = answer(ctx, b, ctx.full, read, {
    expect: { role: 'peer' },
  });
  assert.equal(await codeOf(wrongRole), 'auth/role');
  const given = await answer(ctx, b, ctx.full, read);
  const expect = { audience: ctx.audience, binding: moved };
  assert.equal(
    await codeOf(verify(ctx, given.text, read, { expect })),
    'auth/binding',
  );
});

test('a response answers only the challenge it was made for', async () => {
  const ctx = fresh(await setup());
  const { b } = ctx.w.devices;
  const first = await challengeOf(ctx);
  const second = await challengeOf(ctx);
  const given = await answer(ctx, b, ctx.full, first);
  assert.equal(await codeOf(verify(ctx, given.text, second)), 'auth/challenge');
  const asPeer = await challengeOf(ctx, {
    role: 'peer',
    binding: { local: 'sha-256 AA', remote: 'sha-256 BB' },
  });
  const wrong = await forged(ctx, asPeer, {
    proof: JSON.parse(given.text).proof,
  });
  const body = JSON.parse(wrong.text);
  assert.equal(body.role, 'peer');
  const asServer = { ...asPeer.challenge, role: 'server' };
  const hidden = await ctx.lib.auth.readChallenge(asServer);
  const relabeled = { challenge: hidden.text, issuedAt: NOW };
  const options = {
    text: wrong.text,
    issued: relabeled,
    cache: ctx.cache,
    now: NOW,
  };
  assert.equal(
    await codeOf(ctx.lib.auth.verifyResponse(options)),
    'auth/challenge',
  );
});

test('a revoked device is refused even with an old head', async () => {
  const ctx = fresh(await setup());
  const { b, c } = ctx.w.devices;
  await run(ctx, b, ctx.full);
  const result = run(ctx, c, ctx.early);
  assert.equal(await codeOf(result), 'auth/revoked');
});

test('a stale head is accepted with the current permissions', async () => {
  const ctx = fresh(await setup());
  const { a, b } = ctx.w.devices;
  await run(ctx, b, ctx.full);
  const { principal } = await run(ctx, a, ctx.early);
  assert.equal(principal.stale, true);
  assert.equal(principal.admin, false);
  assert.equal(principal.currentHead, ctx.state.head);
  assert.notEqual(principal.head, principal.currentHead);
  assert.equal(principal.seq, 2);
  const interactive = ctx.lib.records.INTERACTIVE_PERMS;
  assert.deepEqual(principal.perms, interactive);
});

test('a head the verifier does not know is refused', async () => {
  const ctx = fresh(await setup());
  const { b } = ctx.w.devices;
  const read = await challengeOf(ctx);
  const given = await answer(ctx, b, ctx.full, read);
  const proof = JSON.parse(given.text).proof;
  const bogus = 'ab'.repeat(32);
  const lie = await forged(ctx, read, { head: bogus, proof });
  assert.equal(await codeOf(verify(ctx, lie.text, read)), 'auth/unknown-head');
  const position = await forged(ctx, read, { gen: 3, proof });
  assert.equal(await codeOf(verify(ctx, position.text, read)), 'auth/position');
  fresh(ctx);
  const early = await answer(ctx, ctx.w.devices.a, ctx.early, read);
  const text = JSON.parse(early.text);
  const cut = { ...text.proof, events: text.proof.events.slice(0, 1) };
  const half = await forged(ctx, read, {
    userId: text.userId,
    deviceId: ctx.w.devices.a.deviceId,
    descriptor: ctx.w.devices.a.record,
    head: text.head,
    seq: text.seq,
    proof: cut,
    signPrivate: ctx.w.devices.a.keys.signPrivate,
  });
  assert.equal(await codeOf(verify(ctx, half.text, read)), 'auth/unknown-head');
});

test('a branch that is not the canonical history is refused', async () => {
  const ctx = fresh(await setup());
  const { lib, w, events } = ctx;
  const { a, b, c } = w.devices;
  const { membership } = lib;
  const branchState = (
    await membership.replay(w.genesis.text, events.slice(0, 1))
  ).state;
  const fork = await membership.createPermissions({
    state: branchState,
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
    device: b.deviceId,
    perms: ['relay'],
  });
  await run(ctx, b, ctx.full);
  const orphan = await stores(lib, w, [events[0], fork.text], 2);
  const read = await challengeOf(ctx);
  const given = await answer(ctx, a, orphan, read);
  assert.equal(await codeOf(verify(ctx, given.text, read)), 'auth/branch');
  assert.ok(c);
});

test('proofs are bounded and verified', async () => {
  const ctx = fresh(await setup());
  const { a, b } = ctx.w.devices;
  const read = await challengeOf(ctx);
  const given = await answer(ctx, b, ctx.full, read);
  const parsed = JSON.parse(given.text);
  const many = Array.from({ length: 65 }, () => '{}');
  const long = await raw(ctx, b, given, {
    proof: { ...parsed.proof, events: many },
  });
  assert.equal(await codeOf(verify(ctx, long, read)), 'auth/proof-size');
  const damaged = parsed.proof.events.slice();
  damaged[0] = damaged[0].replace('"action":"admit"', '"action":"admix"');
  const bad = await forged(ctx, read, {
    proof: { ...parsed.proof, events: damaged },
  });
  assert.equal(await codeOf(verify(ctx, bad.text, read)), 'auth/proof');
  const skipped = parsed.proof.events.slice(1);
  const gap = await forged(ctx, read, {
    proof: { ...parsed.proof, events: skipped },
  });
  const error = await verify(ctx, gap.text, read).catch((e) => e);
  assert.equal(error.code, 'auth/proof');
  assert.equal(error.reason, 'store/missing-predecessor');
  const wrongShape = { proof: { genesis: 1, events: [] } };
  const shape = await raw(ctx, b, given, wrongShape);
  assert.equal(await codeOf(verify(ctx, shape, read)), 'auth/proof-shape');
  const swapped = { ...parsed.proof, genesis: parsed.proof.events[0] };
  const wrong = await forged(ctx, read, { proof: swapped });
  assert.equal(await codeOf(verify(ctx, wrong.text, read)), 'auth/proof');
  assert.equal(ctx.cache.size(), 0);
  assert.ok(a);
});

test('oversized and non-canonical messages are rejected early', async () => {
  const ctx = fresh(await setup());
  const { auth } = ctx.lib;
  const read = await challengeOf(ctx);
  const huge = ' '.repeat(auth.RESPONSE_MAX_BYTES + 1);
  assert.equal(await codeOf(verify(ctx, huge, read)), 'canonical/oversize');
  const longChallenge = JSON.stringify({ pad: 'x'.repeat(2000) });
  assert.equal(
    await codeOf(auth.readChallenge(longChallenge)),
    'canonical/oversize',
  );
  const spaced = read.text.replace('{', '{ ');
  assert.equal(
    await codeOf(auth.readChallenge(spaced)),
    'canonical/not-canonical',
  );
  assert.equal(await codeOf(verify(ctx, '{}', read)), 'auth/response-shape');
  assert.equal(await codeOf(verify(ctx, 'nope', read)), 'canonical/syntax');
  const extra = ctx.lib.canonical.canonicalText({
    ...read.challenge,
    extra: 1,
  });
  assert.equal(await codeOf(auth.readChallenge(extra)), 'auth/challenge-shape');
});

test('version and suite downgrade are refused', async () => {
  const ctx = fresh(await setup());
  const { auth } = ctx.lib;
  const { b } = ctx.w.devices;
  const read = await challengeOf(ctx);
  const old = { ...read.challenge, protocol: 0 };
  assert.equal(await codeOf(auth.readChallenge(old)), 'protocol/unsupported');
  const newer = { ...read.challenge, protocol: 2 };
  assert.equal(await codeOf(auth.readChallenge(newer)), 'protocol/unsupported');
  const suite = { ...read.challenge, suite: 'xxii-md-v0' };
  assert.equal(await codeOf(auth.readChallenge(suite)), 'protocol/unsupported');
  const version = { ...read.challenge, v: 2 };
  assert.equal(await codeOf(auth.readChallenge(version)), 'auth/version');
  const given = await answer(ctx, b, ctx.full, read);
  const parsed = JSON.parse(given.text);
  const lowered = { ...parsed, protocol: 0 };
  delete lowered.sig;
  const signed = await ctx.lib.suite.sign(
    b.keys.signPrivate,
    'auth',
    lowered,
    auth.RESPONSE_MAX_BYTES,
  );
  const text = ctx.lib.canonical.canonicalText({
    ...lowered,
    sig: ctx.lib.canonical.b64u(signed),
  });
  assert.equal(await codeOf(verify(ctx, text, read)), 'auth/version');
});

test('a signature made for another purpose does not authenticate', async () => {
  const ctx = fresh(await setup());
  const { b } = ctx.w.devices;
  const { auth, suite, canonical } = ctx.lib;
  const read = await challengeOf(ctx);
  const given = await answer(ctx, b, ctx.full, read);
  const parsed = JSON.parse(given.text);
  const body = { ...parsed };
  delete body.sig;
  const signed = await suite.sign(
    b.keys.signPrivate,
    'event',
    body,
    auth.RESPONSE_MAX_BYTES,
  );
  const text = canonical.canonicalText({
    ...body,
    sig: canonical.b64u(signed),
  });
  assert.equal(await codeOf(verify(ctx, text, read)), 'auth/signature');
});

test('a device that is not a member cannot answer a challenge', async () => {
  const ctx = fresh(await setup());
  const { n } = ctx.w.devices;
  const read = await challengeOf(ctx);
  const result = answer(ctx, n, ctx.full, read);
  assert.equal(await codeOf(result), 'auth/not-member');
});

test('the membership cache is bounded and keeps pinned users', async () => {
  const ctx = await setup();
  const { lib } = ctx;
  const cache = lib.cache.createMembershipCache({
    max: 2,
    isPinned: (userId) => userId === ctx.w.genesis.userId,
  });
  await cache.learn({ genesis: ctx.w.genesis.text, events: ctx.events });
  const makers = [];
  for (const label of ['one', 'two', 'three']) {
    const device = await build.deviceOf(lib, 'solo-' + label, label);
    const genesis = await lib.records.createGenesis({
      device: device.body,
      signPrivate: device.keys.signPrivate,
    });
    makers.push(genesis);
  }
  for (const genesis of makers) await cache.learn({ genesis: genesis.text });
  assert.equal(cache.size(), 2);
  assert.equal(cache.has(ctx.w.genesis.userId), true);
  assert.equal(cache.has(makers[0].userId), false);
  assert.equal(cache.has(makers[2].userId), true);
  const again = await cache.learn({ genesis: ctx.w.genesis.text });
  assert.equal(again.learned, false);
  const store = await cache.get(ctx.w.genesis.userId);
  assert.equal((await store.status()).count, ctx.events.length);
  assert.equal(await cache.get('a'.repeat(64)), null);
  const limit = Array.from({ length: 65 }, () => ctx.events[0]);
  const capped = cache.learn({ genesis: ctx.w.genesis.text, events: limit });
  assert.equal(await codeOf(capped), 'auth/proof-size');
});

test('server helpers build the challenge and the expectation', async () => {
  const ctx = fresh(await setup());
  const { auth } = ctx.lib;
  const { b } = ctx.w.devices;
  const read = await auth.serverChallenge(ctx.audience, ctx.binding.conn, 5000);
  assert.equal(read.challenge.role, 'server');
  assert.equal(read.challenge.ttl, 5000);
  assert.deepEqual(read.challenge.binding, ctx.binding);
  const expect = auth.serverExpect(ctx.audience, ctx.binding.conn);
  const given = await answer(ctx, b, ctx.full, read);
  const { principal } = await verify(ctx, given.text, read, { expect });
  assert.equal(principal.deviceId, b.deviceId);
  const moved = auth.serverExpect(ctx.audience, 'A'.repeat(22));
  assert.equal(
    await codeOf(verify(ctx, given.text, read, { expect: moved })),
    'auth/binding',
  );
});

test('challenge table limits may follow live configuration', async () => {
  const ctx = await setup();
  const limits = { owner: 1, total: 5 };
  const table = ctx.lib.auth.createChallengeTable({
    perOwner: () => limits.owner,
    total: () => limits.total,
  });
  const owner = {};
  const issue = async (who) => table.issue(who, await challengeOf(ctx));
  await issue(owner);
  assert.equal(await codeOf(issue(owner)), 'auth/too-many');
  limits.owner = 2;
  await issue(owner);
  limits.total = 2;
  assert.equal(await codeOf(issue({})), 'auth/busy');
});
