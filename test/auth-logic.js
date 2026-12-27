'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/account-build.js');
const { codeOf, codeOfSync } = require('./fakes.js');

const STATIC = '../application/static/';
const NOW = 1700000100000;
const ORIGIN = 'https://chat.example';

const load = async () => {
  const lib = await build.load();
  lib.auth = await import(`${STATIC}auth.js`);
  lib.records = await import(`${STATIC}identity-records.js`);
  return lib;
};

const signed = async (lib, device) => {
  const { descriptor, keys } = device;
  const record = await lib.records.signDescriptor(descriptor, keys.signPrivate);
  return { ...device, record };
};

const lookupOf = (lib, known) => async (userId, events) => {
  const state = known.get(userId);
  if (state !== undefined) return state;
  if (events === null) return null;
  const found = await lib.list.replay(events);
  known.set(found.userId, found);
  return found;
};

const setup = async () => {
  const lib = await load();
  const user = await build.createUser(lib, 'auth');
  await user.add('b');
  await user.add('s', 'storage');
  await user.add('x');
  await user.remove('x');
  const stranger = await build.deviceOf(lib, 'auth-n', 'Stranger');
  const devices = {};
  for (const label of ['a', 'b', 's', 'x']) {
    devices[label] = await signed(lib, user.devices[label]);
  }
  devices.n = await signed(lib, stranger);
  const known = new Map([[user.userId, user.state()]]);
  const lookup = lookupOf(lib, known);
  const audience = await lib.auth.originAudience(ORIGIN);
  const bytes = new Uint8Array(32).fill(7);
  const channel = lib.canonical.b64u(bytes);
  const ctx = { lib, user, devices, known, lookup, audience, bytes };
  return { ...ctx, channel, userId: user.userId };
};

const challengeOf = (ctx, extra = {}) =>
  ctx.lib.auth.createChallenge({
    role: 'server',
    audience: ctx.audience,
    ...extra,
  });

const answer = async (ctx, device, read, extra = {}) => {
  const keys = { deviceId: device.deviceId, ...device.keys };
  return ctx.lib.auth.answerChallenge({
    challenge: read.text,
    keys,
    descriptor: device.record,
    userId: ctx.userId,
    channel: ctx.bytes,
    ...extra,
  });
};

const verify = (ctx, text, read, extra = {}) => {
  const lookup = extra.lookup ?? ctx.lookup;
  const issued = { challenge: read.text, issuedAt: NOW };
  const { expect = { audience: ctx.audience, channel: ctx.channel } } = extra;
  const now = extra.now ?? NOW + 100;
  return ctx.lib.auth.verifyResponse({ text, issued, lookup, now, expect });
};

const run = async (ctx, device, extra = {}) => {
  const read = await challengeOf(ctx);
  const given = await answer(ctx, device, read, extra);
  return verify(ctx, given.text, read);
};

const forged = async (ctx, read, fields, signer) => {
  const { b } = ctx.devices;
  const base = {
    challenge: read.text,
    userId: ctx.userId,
    deviceId: b.deviceId,
    descriptor: b.record,
    channel: ctx.channel,
    signPrivate: b.keys.signPrivate,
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

test('a present device signs in by the account list', async () => {
  const ctx = await setup();
  const { a, b, s } = ctx.devices;
  const { principal } = await run(ctx, b);
  assert.deepEqual(Object.keys(principal).sort(), [
    'admin',
    'deviceId',
    'kind',
    'sessionId',
    'userId',
  ]);
  assert.equal(principal.userId, ctx.userId);
  assert.equal(principal.deviceId, b.deviceId);
  assert.equal(principal.kind, 'full');
  assert.equal(principal.admin, false);
  assert.equal(principal.sessionId.length, 22);
  assert.equal((await run(ctx, a)).principal.admin, true);
  assert.equal((await run(ctx, s)).principal.kind, 'storage');
});

test('an unknown account signs in only with its events', async () => {
  const ctx = await setup();
  ctx.known.clear();
  const { b } = ctx.devices;
  assert.equal(await codeOf(run(ctx, b)), 'auth/unknown-user');
  const events = ctx.user.texts();
  const { principal } = await run(ctx, b, { events });
  assert.equal(principal.deviceId, b.deviceId);
  assert.equal(ctx.known.get(ctx.userId).seq, ctx.user.state().seq);
  const given = await answer(ctx, b, await challengeOf(ctx), { events });
  assert.ok(given.text.includes('"events"'));
  const plain = await answer(ctx, b, await challengeOf(ctx));
  assert.ok(!plain.text.includes('"events"'));
});

test('events in a response are bounded', async () => {
  const ctx = await setup();
  const { b } = ctx.devices;
  const read = await challengeOf(ctx);
  const many = Array.from({ length: 65 }, () => 'x');
  for (const events of [[], many, [7], 'text']) {
    const made = answer(ctx, b, read, { events });
    assert.equal(await codeOf(made), 'auth/events');
  }
});

test('a removed device is distinct from one never in the list', async () => {
  const ctx = await setup();
  const { x, n } = ctx.devices;
  assert.equal(await codeOf(run(ctx, x)), 'auth/revoked');
  assert.equal(await codeOf(run(ctx, n)), 'auth/unknown-user');
  const events = ctx.user.texts();
  assert.equal(await codeOf(run(ctx, n, { events })), 'auth/unknown-user');
  ctx.known.clear();
  assert.equal(await codeOf(run(ctx, n)), 'auth/unknown-user');
});

test('forged identities do not authenticate', async () => {
  const ctx = await setup();
  const { a, n } = ctx.devices;
  const read = await challengeOf(ctx);
  const stolen = await forged(ctx, read, {}, a);
  assert.equal(await codeOf(verify(ctx, stolen.text, read)), 'auth/signature');
  const wrongId = await forged(ctx, read, { deviceId: a.deviceId });
  assert.equal(await codeOf(verify(ctx, wrongId.text, read)), 'auth/device');
  const mine = await forged(ctx, read, {}, n);
  assert.equal(await codeOf(verify(ctx, mine.text, read)), 'auth/signature');
  const other = { ...ctx, lookup: async () => ctx.user.state() };
  const user = await forged(ctx, read, { userId: 'f'.repeat(64) });
  assert.equal(await codeOf(verify(other, user.text, read)), 'auth/user');
});

test('a descriptor is checked by its key and signature', async () => {
  const ctx = await setup();
  const { a, b } = ctx.devices;
  const renamed = { ...b.descriptor, name: 'Evil twin' };
  const { signDescriptor } = ctx.lib.records;
  const resigned = await signDescriptor(renamed, b.keys.signPrivate);
  const first = await challengeOf(ctx);
  const named = await forged(ctx, first, { descriptor: resigned });
  const { principal } = await verify(ctx, named.text, first);
  assert.equal(principal.deviceId, b.deviceId);
  const torn = { ...b.record, name: 'Evil twin' };
  const second = await challengeOf(ctx);
  const edited = await forged(ctx, second, { descriptor: torn });
  const tornCode = await codeOf(verify(ctx, edited.text, second));
  assert.equal(tornCode, 'descriptor/signature');
  const state = ctx.user.state();
  const swap = (device) =>
    device.deviceId === b.deviceId
      ? { ...device, sign: a.descriptor.sign }
      : device;
  const devices = state.devices.map(swap);
  const lookup = async () => ({ ...state, devices });
  const third = await challengeOf(ctx);
  const given = await answer(ctx, b, third);
  const code = await codeOf(verify(ctx, given.text, third, { lookup }));
  assert.equal(code, 'auth/descriptor');
});

test('challenges carry role, audience and a short ttl', async () => {
  const ctx = await setup();
  const { auth } = ctx.lib;
  const read = await challengeOf(ctx);
  const { challenge } = read;
  assert.deepEqual(Object.keys(challenge).sort(), [
    'audience',
    'id',
    'nonce',
    'protocol',
    'role',
    'suite',
    'ttl',
    'v',
  ]);
  assert.equal(challenge.v, 2);
  assert.equal(challenge.protocol, 1);
  assert.equal(challenge.suite, 'xxii-md-v1');
  assert.equal(challenge.role, 'server');
  assert.equal(challenge.audience, ctx.audience);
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
  assert.equal(await codeOf(challengeOf(ctx, { role: 'peer' })), 'auth/role');
  const conn = { ...challenge, binding: { conn: 'A'.repeat(22) } };
  assert.equal(await codeOf(auth.readChallenge(conn)), 'auth/challenge-shape');
  assert.equal(await auth.originAudience(ORIGIN), ctx.audience);
  assert.notEqual(await auth.originAudience('https://other'), ctx.audience);
  assert.equal(await codeOf(auth.originAudience('')), 'auth/audience');
});

test('a response in the peer role is refused', async () => {
  const ctx = await setup();
  const { b } = ctx.devices;
  const read = await challengeOf(ctx);
  const given = await answer(ctx, b, read);
  const relabeled = await raw(ctx, b, given, { role: 'peer' });
  assert.equal(await codeOf(ctx.lib.auth.readResponse(relabeled)), 'auth/role');
  assert.equal(await codeOf(verify(ctx, relabeled, read)), 'auth/role');
  const { principal } = await verify(ctx, given.text, read);
  assert.equal(principal.deviceId, b.deviceId);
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
  const given = await answer(ctx, ctx.devices.b, read);
  const late = clock + 30001;
  const { lookup } = ctx;
  const options = { text: given.text, issued, lookup, now: late };
  assert.equal(await codeOf(auth.verifyResponse(options)), 'auth/expired');
  const early = { ...options, now: clock + 30000 };
  const expect = { channel: ctx.channel };
  const result = await auth.verifyResponse({ ...early, expect });
  assert.equal(result.principal.deviceId, ctx.devices.b.deviceId);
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

test('wrong audience or role is refused on both sides', async () => {
  const ctx = await setup();
  const { b } = ctx.devices;
  const read = await challengeOf(ctx);
  const other = await ctx.lib.auth.originAudience('https://evil.example');
  const audience = { expect: { audience: other } };
  const wrongAudience = answer(ctx, b, read, audience);
  assert.equal(await codeOf(wrongAudience), 'auth/audience');
  const wrongRole = answer(ctx, b, read, {
    expect: { role: 'peer' },
  });
  assert.equal(await codeOf(wrongRole), 'auth/role');
  const given = await answer(ctx, b, read);
  const expect = { audience: other, channel: ctx.channel };
  assert.equal(
    await codeOf(verify(ctx, given.text, read, { expect })),
    'auth/audience',
  );
});

test('a response is bound to the session it was made in', async () => {
  const ctx = await setup();
  const { b } = ctx.devices;
  const read = await challengeOf(ctx);
  const given = await answer(ctx, b, read);
  const { channel } = JSON.parse(given.text);
  assert.equal(channel, ctx.channel);
  const elsewhere = ctx.lib.canonical.b64u(new Uint8Array(32).fill(9));
  const moved = { audience: ctx.audience, channel: elsewhere };
  assert.equal(
    await codeOf(verify(ctx, given.text, read, { expect: moved })),
    'auth/binding',
  );
  const unbound = { audience: ctx.audience };
  assert.equal(
    await codeOf(verify(ctx, given.text, read, { expect: unbound })),
    'auth/binding',
  );
  const short = { audience: ctx.audience, channel: ctx.channel.slice(1) };
  assert.equal(
    await codeOf(verify(ctx, given.text, read, { expect: short })),
    'auth/binding',
  );
  const rewritten = ctx.lib.canonical.canonicalText({
    ...JSON.parse(given.text),
    channel: elsewhere,
  });
  assert.equal(
    await codeOf(verify(ctx, rewritten, read, { expect: moved })),
    'auth/signature',
  );
  const { principal } = await verify(ctx, given.text, read);
  assert.equal(principal.deviceId, b.deviceId);
});

test('a response carries a 32-byte channel or none is made', async () => {
  const ctx = await setup();
  const { b } = ctx.devices;
  const read = await challengeOf(ctx);
  for (const channel of [undefined, null, ctx.channel, new Uint8Array(31)]) {
    const made = answer(ctx, b, read, { channel });
    assert.equal(await codeOf(made), 'auth/binding');
  }
  const given = await answer(ctx, b, read);
  const parsed = JSON.parse(given.text);
  delete parsed.channel;
  const missing = ctx.lib.canonical.canonicalText(parsed);
  assert.equal(await codeOf(verify(ctx, missing, read)), 'auth/response-shape');
  const shapes = [ctx.channel.slice(2), 7, '', `${ctx.channel}AA`];
  for (const channel of shapes) {
    const text = await raw(ctx, b, given, { channel });
    assert.equal(
      await codeOf(ctx.lib.auth.readResponse(text)),
      'auth/response-shape',
    );
    assert.equal(await codeOf(verify(ctx, text, read)), 'auth/response-shape');
  }
});

test('a response answers only the challenge it was made for', async () => {
  const ctx = await setup();
  const { b } = ctx.devices;
  const first = await challengeOf(ctx);
  const second = await challengeOf(ctx);
  const given = await answer(ctx, b, first);
  assert.equal(await codeOf(verify(ctx, given.text, second)), 'auth/challenge');
});

test('oversized and non-canonical messages are rejected early', async () => {
  const ctx = await setup();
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
  const ctx = await setup();
  const { auth } = ctx.lib;
  const { b } = ctx.devices;
  const read = await challengeOf(ctx);
  const old = { ...read.challenge, protocol: 0 };
  assert.equal(await codeOf(auth.readChallenge(old)), 'protocol/unsupported');
  const newer = { ...read.challenge, protocol: 2 };
  assert.equal(await codeOf(auth.readChallenge(newer)), 'protocol/unsupported');
  const suite = { ...read.challenge, suite: 'xxii-md-v0' };
  assert.equal(await codeOf(auth.readChallenge(suite)), 'protocol/unsupported');
  const version = { ...read.challenge, v: 3 };
  assert.equal(await codeOf(auth.readChallenge(version)), 'auth/version');
  const conn = { conn: ctx.lib.canonical.b64u(new Uint8Array(16)) };
  const v1 = { ...read.challenge, v: 1, binding: conn };
  assert.equal(await codeOf(auth.readChallenge(v1)), 'auth/version');
  const given = await answer(ctx, b, read);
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
  const unbound = { ...parsed, v: 1 };
  delete unbound.channel;
  const first = await raw(ctx, b, { text: JSON.stringify(unbound) }, {});
  assert.equal(await codeOf(auth.readResponse(first)), 'auth/version');
  assert.equal(await codeOf(verify(ctx, first, read)), 'auth/version');
});

test('a signature made for another purpose does not authenticate', async () => {
  const ctx = await setup();
  const { b } = ctx.devices;
  const { auth, suite, canonical } = ctx.lib;
  const read = await challengeOf(ctx);
  const given = await answer(ctx, b, read);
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

test('server helpers build the challenge and the expectation', async () => {
  const ctx = await setup();
  const { auth } = ctx.lib;
  const { b } = ctx.devices;
  const read = await auth.serverChallenge(ctx.audience, 5000);
  assert.equal(read.challenge.role, 'server');
  assert.equal(read.challenge.ttl, 5000);
  assert.equal(Object.hasOwn(read.challenge, 'binding'), false);
  const expect = auth.serverExpect(ctx.audience, ctx.bytes);
  assert.deepEqual(expect, {
    role: 'server',
    audience: ctx.audience,
    channel: ctx.channel,
  });
  const given = await answer(ctx, b, read);
  const { principal } = await verify(ctx, given.text, read, { expect });
  assert.equal(principal.deviceId, b.deviceId);
  const moved = auth.serverExpect(ctx.audience, new Uint8Array(32).fill(1));
  assert.equal(
    await codeOf(verify(ctx, given.text, read, { expect: moved })),
    'auth/binding',
  );
  assert.equal(
    codeOfSync(() => auth.serverExpect(ctx.audience, new Uint8Array(16))),
    'auth/binding',
  );
  assert.equal(
    codeOfSync(() => auth.serverExpect(ctx.audience, ctx.channel)),
    'auth/binding',
  );
});

test('the channel context is the challenge id', async () => {
  const ctx = await setup();
  const { auth } = ctx.lib;
  assert.equal(auth.AUTH_CHANNEL, 'xxii/v1/auth-channel');
  const read = await challengeOf(ctx);
  const context = auth.channelContext(read.challengeId);
  assert.equal(new TextDecoder().decode(context), read.challengeId);
  assert.equal(context.length, 64);
  assert.equal(
    codeOfSync(() => auth.channelContext(read.challenge.id)),
    'auth/challenge',
  );
  assert.equal(
    codeOfSync(() => auth.channelContext(read.challengeId.toUpperCase())),
    'auth/challenge',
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
