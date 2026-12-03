'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/membership-build.js');
const { durable } = require('./fixtures/multi-device/replica.js');

const STATIC = '../application/static/';

const codeOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

const setup = async () => {
  const lib = await build.addStore(await build.load());
  lib.authorship = await import(STATIC + 'authorship.js');
  const chain = await build.chain(lib);
  const backend = lib.store.createMemoryBackend();
  await lib.store.initStore({ backend, genesis: chain.w.genesis.text });
  const store = await lib.store.openStore({ backend });
  for (const text of chain.events) await store.submit(text);
  const { userId } = chain.w.genesis;
  const resolve = async (id) => (id === userId ? store : null);
  return { lib, store, resolve, userId, ...chain };
};

const lww = (value) => ({ $lww: { value, time: 1, replica: 'r' } });

const messageOf = (userId, extra = {}) => ({
  chat: 'general',
  author: userId,
  content: 'hello',
  ...extra,
});

const sealed = (ctx, device, id, record, entity = 'message') =>
  ctx.lib.authorship.sealProof({
    entity,
    id,
    record,
    state: { userId: ctx.userId, head: ctx.state.head },
    deviceId: device.deviceId,
    signPrivate: device.keys.signPrivate,
  });

test('any authorized device of the author proves authorship', async () => {
  const ctx = await setup();
  const { a, b } = ctx.w.devices;
  const record = messageOf(ctx.userId);
  for (const device of [a, b]) {
    const text = await sealed(ctx, device, 'm1', record);
    const found = await ctx.lib.authorship.verifyProof({
      text,
      entity: 'message',
      id: 'm1',
      record,
      resolve: ctx.resolve,
    });
    assert.equal(found.userId, ctx.userId);
    assert.equal(found.deviceId, device.deviceId);
    const shown = { ...record, proof: text };
    const trust = await ctx.lib.authorship.trustOf({
      record: shown,
      entity: 'message',
      id: 'm1',
      resolve: ctx.resolve,
    });
    assert.equal(trust, 'verified');
  }
});

test('a forged author, owner or target breaks the proof', async () => {
  const ctx = await setup();
  const { a } = ctx.w.devices;
  const { authorship } = ctx.lib;
  const record = messageOf(ctx.userId);
  const text = await sealed(ctx, a, 'm1', record);
  const check = (options) =>
    codeOf(authorship.verifyProof({ text, resolve: ctx.resolve, ...options }));
  const eve = 'e'.repeat(64);
  const forged = messageOf(eve);
  const base = { entity: 'message', id: 'm1' };
  assert.equal(await check({ ...base, record: forged }), 'authorship/record');
  assert.equal(await check({ ...base, id: 'm2', record }), 'authorship/target');
  assert.equal(
    await check({ ...base, entity: 'post', record }),
    'authorship/target',
  );
  assert.equal(await check({ ...base, record }), '');
  const foreign = async () => null;
  assert.equal(
    await check({ ...base, record, resolve: foreign }),
    'authorship/unknown-user',
  );
  const trust = await authorship.trustOf({
    record: { ...forged, proof: text },
    entity: 'message',
    id: 'm1',
    resolve: ctx.resolve,
  });
  assert.equal(trust, 'unverified');
});

test('a device cannot sign for another user', async () => {
  const ctx = await setup();
  const { a } = ctx.w.devices;
  const { authorship } = ctx.lib;
  const eve = 'e'.repeat(64);
  const record = messageOf(eve);
  const state = { userId: eve, head: ctx.state.head };
  const options = {
    entity: 'message',
    id: 'm1',
    record,
    state,
    deviceId: a.deviceId,
    signPrivate: a.keys.signPrivate,
  };
  const mine = messageOf(ctx.userId);
  assert.equal(
    await codeOf(authorship.sealProof({ ...options, record: mine })),
    'authorship/user',
  );
  const text = await authorship.sealProof(options);
  const found = await codeOf(
    authorship.verifyProof({
      text,
      entity: 'message',
      id: 'm1',
      record,
      resolve: async () => ctx.store,
    }),
  );
  assert.equal(found, 'operation/user');
});

test('delta changes to immutable fields are rejected', () => {
  const lib = { authorship: null };
  return import(STATIC + 'authorship-rules.js').then((authorship) => {
    lib.authorship = authorship;
    const record = { chat: 'general', author: 'alice', content: 'hi' };
    const same = {
      entity: 'message',
      target: 'm1',
      data: { author: lww('alice'), content: lww('edited') },
    };
    assert.equal(authorship.violation({ record, delta: same }), '');
    const forged = {
      entity: 'message',
      target: 'm1',
      data: { author: lww('eve') },
    };
    assert.equal(authorship.violation({ record, delta: forged }), 'immutable');
    const moved = { entity: 'message', target: 'm1', data: { chat: lww('x') } };
    assert.equal(authorship.violation({ record, delta: moved }), 'immutable');
    const owner = { entity: 'chat', target: 'c', data: { owner: lww('eve') } };
    const channel = { name: 'c', owner: 'alice' };
    assert.equal(
      authorship.violation({ record: channel, delta: owner }),
      'immutable',
    );
    const fresh = { entity: 'message', target: 'm9', data: forged.data };
    assert.equal(authorship.violation({ record: undefined, delta: fresh }), '');
    const name = { entity: 'chat', target: 'c', data: { name: lww('n') } };
    assert.equal(authorship.violation({ record: channel, delta: name }), '');
  });
});

test('a conflicting create keeps the first proof and bytes', async () => {
  const authorship = await import(STATIC + 'authorship-rules.js');
  const record = { chat: 'general', author: 'alice', proof: 'one' };
  const again = {
    entity: 'message',
    target: 'm1',
    data: { chat: lww('general'), proof: lww('one') },
  };
  assert.equal(authorship.violation({ record, delta: again }), '');
  const other = { ...again, data: { proof: lww('two') } };
  assert.equal(authorship.violation({ record, delta: other }), 'proof');
  const late = { ...again, data: { proof: lww('two') } };
  assert.equal(authorship.violation({ record: {}, delta: late }), '');
});

test('guard combines the stateless check with record rules', async () => {
  const authorship = await import(STATIC + 'authorship-rules.js');
  const chat = await import(STATIC + 'chat.js');
  const records = new Map();
  const replica = { get: (id) => records.get(id) };
  const guard = authorship.guardOf(chat.validate, () => replica);
  const created = {
    id: 'd1',
    entity: 'message',
    target: 'm1',
    data: { author: lww('alice'), chat: lww('general') },
  };
  assert.equal(guard(created), true);
  records.set('m1', { author: 'alice', chat: 'general' });
  const forged = { ...created, data: { author: lww('eve') } };
  assert.equal(guard(forged), false);
  const invalid = { ...created, data: { nothing: lww('x') } };
  assert.equal(guard(invalid), false);
});

test('only the current author or owner may change a record', async () => {
  const { mayModify } = await import(STATIC + 'authorship-rules.js');
  const record = { author: 'alice', chat: 'general' };
  const user = (who) => mayModify({ record, entity: 'message', user: who });
  assert.equal(user('alice'), true);
  assert.equal(user('bob'), false);
  const channel = { owner: 'alice' };
  const own = mayModify({ record: channel, entity: 'chat', user: 'alice' });
  assert.equal(own, true);
  const none = mayModify({ record: {}, entity: 'message', user: 'alice' });
  assert.equal(none, false);
  const unknown = mayModify({ record, entity: 'author', user: 'alice' });
  assert.equal(unknown, false);
});

test('proof text is bounded and strictly shaped', async () => {
  const ctx = await setup();
  const { authorship } = ctx.lib;
  const read = (text) =>
    codeOf(Promise.resolve().then(() => authorship.readProof(text)));
  assert.equal(await read('x'.repeat(2000)), 'authorship/size');
  assert.equal(await read(5), 'authorship/size');
  assert.notEqual(await read('{"a":1}'), '');
  const { a } = ctx.w.devices;
  const record = messageOf(ctx.userId);
  const text = await sealed(ctx, a, 'm1', record);
  assert.equal(await read(text), '');
  assert.ok(text.length <= authorship.PROOF_MAX_BYTES);
  const recordWithLongChat = messageOf(ctx.userId, { chat: 'é'.repeat(400) });
  const oversize = sealed(ctx, a, 'm1', recordWithLongChat);
  assert.equal(await codeOf(oversize), 'authorship/size');
});

test('hosted assignments preserve authors and room owners', async (t) => {
  const { createHostedRecords } = await import(STATIC + 'hosted-records.js');
  const replica = durable();
  t.after(() => replica.close());
  await replica.open();
  const scope = 'hosted:chat:general';
  const original = 'a'.repeat(64);
  const foreign = 'b'.repeat(64);
  let userId = original;
  const { signal } = new AbortController();
  const lease = () => ({ version: 0, signal, scopes: new Set([scope]) });
  const service = createHostedRecords({
    replica,
    lease,
    account: () => ({ userId }),
  });
  await replica.assign(
    'chat',
    'general',
    { name: 'General', owner: original, created: 1 },
    { scope, sync: true },
  );
  const message = {
    entity: 'message',
    target: 'm1',
    fields: {
      chat: 'general',
      author: original,
      content: 'hello',
      timestamp: 1,
    },
  };
  await service.assign(message);
  const room = { entity: 'chat', target: 'general' };
  userId = foreign;
  await assert.rejects(
    service.assign({ ...message, fields: { content: 'bad' } }),
    { code: 'hosting/author' },
  );
  await assert.rejects(
    service.assign({ ...message, fields: { author: foreign } }),
    { code: 'hosting/mutation' },
  );
  await assert.rejects(
    service.assign({ ...room, fields: { owner: foreign } }),
    { code: 'hosting/mutation' },
  );
  assert.equal((await replica.read('m1')).data.author, original);
  assert.equal((await replica.read('general')).data.owner, original);
  userId = original;
  const edited = await service.assign({ ...message, fields: { content: 'x' } });
  assert.equal(edited.value.content, 'x');
});

test('the narrow signing service refuses malformed bodies', async () => {
  const ctx = await setup();
  const { a } = ctx.w.devices;
  const service = await import(STATIC + 'authorship-service.js');
  const identity = {
    use: async (task) =>
      task({ deviceId: a.deviceId, signPrivate: a.keys.signPrivate }),
    useMembership: async (task) => task(ctx.store),
  };
  const { api } = service.createAuthorshipService({ identity });
  const fields = { author: ctx.userId, chat: 'general' };
  const done = await api.sign({ entity: 'message', id: 'm1', fields });
  const checked = await api.verify({
    proof: done.proof,
    entity: 'message',
    id: 'm1',
    record: { ...fields, content: 'free text is not signed' },
  });
  assert.equal(checked.trust, 'verified');
  assert.equal(checked.deviceId, a.deviceId);
  const bad = (args) => codeOf(api.sign(args));
  const eve = { author: 'e'.repeat(64), chat: 'general' };
  assert.equal(
    await bad({ entity: 'message', id: 'm1', fields: eve }),
    'authorship/user',
  );
  const extra = { ...fields, content: 'x' };
  assert.equal(
    await bad({ entity: 'message', id: 'm1', fields: extra }),
    'authorship/fields',
  );
  assert.equal(
    await bad({ entity: 'author', id: 'm1', fields }),
    'authorship/entity',
  );
  assert.equal(
    await bad({ entity: 'constructor', id: 'm1', fields }),
    'authorship/entity',
  );
  assert.equal(
    await bad({ entity: 'message', id: '', fields }),
    'authorship/id',
  );
  assert.equal(
    await bad({ entity: 'message', id: 'm1', fields: [] }),
    'authorship/entity',
  );
  const stranger = await api.verify({
    proof: done.proof,
    entity: 'message',
    id: 'm1',
    record: eve,
  });
  assert.equal(stranger.trust, 'unverified');
});

test('a storage-only device cannot prove public authorship', async () => {
  const ctx = await setup();
  const { c } = ctx.w.devices;
  const { createAuthorshipService } = await import(
    STATIC + 'authorship-service.js'
  );
  const state = ctx.states[1];
  const identity = {
    use: async (task) =>
      task({ deviceId: c.deviceId, signPrivate: c.keys.signPrivate }),
    useMembership: async (task) => task({ status: async () => ({ state }) }),
  };
  const { api } = createAuthorshipService({ identity });
  const entity = 'message';
  const id = 'm1';
  const fields = { author: ctx.userId, chat: 'general' };
  const sign = api.sign({ entity, id, fields });
  assert.equal(await codeOf(sign), 'authorship/denied');
  const text = await sealed({ ...ctx, state }, c, id, fields);
  const verify = ctx.lib.authorship.verifyProof({
    text,
    entity,
    id,
    record: fields,
    resolve: ctx.resolve,
  });
  assert.equal(await codeOf(verify), 'authorship/denied');
});

test('direct records carry the author of the signing user', async () => {
  const { directViolation } = await import(STATIC + 'authorship-rules.js');
  const check = (record, data, userId = 'alice') =>
    directViolation({
      record,
      delta: { entity: 'message', target: 'm', data },
      userId,
    });
  const own = { author: 'alice', chat: 'c' };
  assert.equal(check(undefined, { author: lww('alice') }), '');
  assert.equal(check(undefined, { author: lww('bob') }), 'author');
  assert.equal(check(undefined, { content: lww('x') }), 'author');
  assert.equal(check(own, { content: lww('x') }, 'bob'), 'foreign');
  assert.equal(check(own, { pinned: lww(true), op: lww('o') }, 'bob'), '');
  assert.equal(check(own, { content: lww('x') }), '');
  assert.equal(check(own, { chat: lww('z') }), 'immutable');
  const receipt = { entity: 'receipt', target: 'wm:x', data: {} };
  const found = directViolation({ record: {}, delta: receipt, userId: 'a' });
  assert.equal(found, '');
});
