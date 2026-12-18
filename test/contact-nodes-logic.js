'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const build = require('./fixtures/multi-device/account-build.js');

const STATIC = '../application/static/';
const setup = async () => {
  const lib = await build.load();
  const auth = await import(`${STATIC}auth.js`);
  const records = await import(`${STATIC}identity-records.js`);
  const gs = require('globalstorage');
  const keys = await gs.generateKeys('sign');
  const publicKey = await gs.exportKey(keys.publicKey, 'pem');
  const fingerprint = await gs.digest('xxii:node:key:1', publicKey);
  const endpoint = 'https://bob.example';
  const replica = crypto.randomUUID();
  const home = { endpoint, replica, fingerprint };
  const alice = await build.createUser(lib, 'guest');
  const { userId } = alice;
  const device = alice.devices.a;
  const { deviceId } = device;
  const descriptor = await records.signDescriptor(
    device.descriptor,
    device.keys.signPrivate,
  );
  const peer = 'e'.repeat(64);
  const conversation = lib.ids.conversationIdOf(peer, userId);
  const request = 'a'.repeat(64);
  const route = { userId, deviceId, home, peer, request, conversation };
  const state = { route, owner: { userId, deviceId, descriptor } };
  const identity = {
    api: { identity: async () => state.owner },
    snapshot: () => ({ state: 'ready' }),
    use: (task) => task({ ...device.keys, deviceId }),
    useAccount: (task) => task(alice),
  };
  const audience = await auth.originAudience(endpoint);
  const channel = new Uint8Array(32).fill(9);
  const log = [];
  const clients = [];
  const options = { identity, route: () => state.route, idle: 25 };
  const connect = (url, settings) => {
    assert.equal(url, 'wss://bob.example');
    const client = new EventEmitter();
    clients.push(client);
    const der = crypto.subtle.exportKey('spki', keys.publicKey);
    client.open = async () => {
      const { createHash } = require('node:crypto');
      const hash = createHash('sha256').update(Buffer.from(await der));
      const fingerprint = `sha-256:${hash.digest('hex')}`;
      const peer = { key: keys.publicKey, fingerprint };
      client.protection = { endpoint: { peer } };
      const valid = await settings.protection.verify(peer);
      if (!valid) throw new Error('refused');
      client.active = true;
    };
    client.close = () => {
      client.active = false;
    };
    client.load = async () => {};
    let issued;
    client.exportBinding = async () => channel;
    client.api = {
      signal: Object.assign(new EventEmitter(), { send: async () => true }),
      call: new EventEmitter(),
      auth: {
        challenge: async ({ origin, nonce }) => {
          assert.equal(origin, endpoint);
          const made = await auth.serverChallenge(audience);
          issued = { challenge: made.challenge, issuedAt: Date.now() };
          const sessionId = made.challenge.id;
          const data = { endpoint, replica, nonce, sessionId };
          const label = 'xxii:node:descriptor:1';
          const signature = await gs.sign(keys.privateKey, label, data);
          const node = { ...data, publicKey, signature };
          return { challenge: made.text, node };
        },
        evidence: async (args) => {
          log.push(args);
          return state.evidence ? state.evidence(args) : true;
        },
        authenticate: async ({ response }) => {
          const { record } = await auth.readResponse(response);
          const id = record.guest.conversation;
          assert.deepEqual(record.guest, {
            conversation: id,
            peer: options.route(id).peer,
            replica,
            seq: alice.state().seq,
            head: alice.state().head,
          });
          assert.equal(record.events, undefined);
          const expect = auth.serverExpect(audience, channel);
          const lookup = build.lookupOf(alice);
          await auth.verifyResponse({
            text: response,
            issued,
            lookup,
            expect: { ...expect, guest: true },
          });
          log.push('login');
          return { sessionId: issued.challenge.id };
        },
      },
      protected: {
        introduce: async (args) => {
          log.push(args);
          return true;
        },
      },
      chats: {
        mark: async ({ op }) => {
          log.push(op);
          await state.mark?.();
          return true;
        },
      },
    };
    return client;
  };
  options.connect = connect;
  return { lib, alice, auth, identity, options, state, route, clients, log };
};

test('a guest signs the pair, replica and head, without events', async () => {
  const { auth, identity, alice, route, lib } = await setup();
  const { peer, conversation, home, userId } = route;
  const { seq, head } = alice.state();
  const guest = { peer, conversation, replica: home.replica, seq, head };
  const audience = await auth.originAudience(home.endpoint);
  const made = await auth.serverChallenge(audience);
  const descriptor = (await identity.api.identity()).descriptor;
  const keys = await identity.use((keys) => keys);
  const channel = new Uint8Array(32);
  const answer = (patch) =>
    auth.answerChallenge({
      challenge: made.text,
      userId,
      descriptor,
      channel,
      keys,
      guest,
      ...patch,
    });
  const { text } = await answer({});
  assert.deepEqual(JSON.parse(text).guest, guest);
  for (const patch of [
    { peer: userId },
    { replica: 'bad' },
    { seq: 0 },
    { head: '?' },
    { extra: true },
    { conversation: 'x' },
    { peer: 'a'.repeat(64) },
  ]) {
    await assert.rejects(answer({ guest: { ...guest, ...patch } }));
  }
  await assert.rejects(answer({ events: alice.texts() }));
  const record = JSON.parse(text);
  const invalid = { ...record, guest: { ...guest, seq: 2 } };
  const issued = { challenge: made.challenge, issuedAt: Date.now() };
  const lookup = build.lookupOf(alice);
  const expect = auth.serverExpect(audience, channel);
  const verify = (text, guest) =>
    auth.verifyResponse({ text, issued, lookup, expect: { ...expect, guest } });
  await assert.rejects(verify(lib.canonical.canonicalText(invalid), true));
  await assert.rejects(verify(text, false));
  await alice.add('b');
  await assert.rejects(verify(text, true));
});

const start = async (t, ctx, extra = {}) => {
  const { createContactNodes } = await import(`${STATIC}contact-nodes.js`);
  const nodes = createContactNodes({ ...ctx.options, ...extra });
  t.after(() => nodes.close());
  return nodes;
};

test('one lazy connection, calls in order, then idle close', async (t) => {
  const ctx = await setup();
  const { route, clients, state, log } = ctx;
  const nodes = await start(t, ctx);
  const { conversation } = route;
  const mark = (op) => nodes.call(conversation, 'chats/mark', { op });
  assert.equal(clients.length, 0);
  const wait = Promise.withResolvers();
  const started = Promise.withResolvers();
  state.mark = () => {
    started.resolve();
    return wait.promise;
  };
  const calls = Promise.all([mark('first'), mark('second')]);
  await Promise.race([calls, started.promise]);
  assert.equal(log.at(-1), 'first');
  wait.resolve();
  assert.deepEqual(await calls, [true, true]);
  assert.equal(clients.length, 1);
  assert.deepEqual(log.slice(-3), ['login', 'first', 'second']);
  assert.equal(nodes.state(conversation).connected, true);
  await require('node:timers/promises').setTimeout(50);
  assert.equal(clients[0].active, false);
});

test('no connection into the own network from outside', async (t) => {
  const ctx = await setup();
  const { route, clients, state } = ctx;
  const nodes = await start(t, ctx);
  const here = 'https://home.example';
  for (const endpoint of ['https://192.168.1.1', 'https://[::ffff:7f00:1]']) {
    state.route = { ...route, home: { ...route.home, endpoint }, here };
    const marked = nodes.call(route.conversation, 'chats/mark', { op: 'a' });
    await assert.rejects(marked, { code: 'guest/unavailable' });
  }
  assert.equal(clients.length, 0);
});

test('only confirmed evidence advances the cursor', async (t) => {
  const ctx = await setup();
  const { route, state, alice, log } = ctx;
  const nodes = await start(t, ctx, { backoff: 0 });
  const { conversation } = route;
  const token = ctx.lib.canonical.b64u(
    crypto.getRandomValues(new Uint8Array(32)),
  );
  const introduce = () =>
    nodes.introduce(conversation, { text: 'hello', token });
  state.evidence = () => {
    throw new Error('lost');
  };
  await assert.rejects(introduce());
  state.evidence = null;
  await introduce();
  assert.deepEqual(log[0], log[1]);
  assert.deepEqual(log[0].events, alice.texts());
  assert.equal(log[0].after, 0);
  assert.equal(log[0].token, token);
  assert.deepEqual(log[2], { text: 'hello', token });
  await alice.add('b');
  await alice.remove('b');
  await nodes.evidence(conversation);
  assert.equal(log[3].after, 1);
  assert.deepEqual(log[3].events, alice.texts().slice(1));
  assert.equal(log[3].request, route.request);
  await nodes.evidence(conversation);
  assert.equal(log.length, 4);
});

test('a wrong key or descriptor stops evidence', async (t) => {
  for (const patch of [
    { fingerprint: '3'.repeat(64) },
    { replica: crypto.randomUUID() },
  ]) {
    const ctx = await setup();
    const { route, clients, log } = ctx;
    const original = { ...route.home };
    Object.assign(route.home, patch);
    const seen = [];
    const onKey = (id, matches) => seen.push([id, matches]);
    const nodes = await start(t, ctx, { onKey });
    const run = () => nodes.evidence(route.conversation);
    await assert.rejects(run(), { code: 'node/key-mismatch' });
    assert.equal(nodes.state(route.conversation).code, 'node/key-mismatch');
    nodes.close('another conversation');
    await assert.rejects(run());
    assert.equal(clients.length, 1);
    assert.equal(clients[0].active, false);
    assert.deepEqual(log, []);
    assert.deepEqual(seen, [[route.conversation, false]]);
    nodes.close();
    route.home = original;
    await run();
    assert.deepEqual(seen[1], [route.conversation, true]);
  }
});

test('a block, lock or account change stops introduction', async (t) => {
  for (const change of ['block', 'lock', 'switch']) {
    const ctx = await setup();
    const { route, state, clients, log } = ctx;
    const nodes = await start(t, ctx);
    state.evidence = () => {
      if (change === 'block') state.route = null;
      if (change === 'lock') nodes.close();
      if (change === 'switch') state.owner = null;
      return true;
    };
    const intro = nodes.introduce(route.conversation, { text: 'accept' });
    await assert.rejects(intro);
    assert.equal(log.length, 1);
    assert.equal(clients[0].active, false);
  }
});

test('evidence pages stop at both limits and count UTF-8 bytes', async () => {
  const { evidencePage } = await import(`${STATIC}contact-nodes.js`);
  const full = 'é'.repeat(4096);
  assert.equal(evidencePage(Array(17).fill('event'), 0).length, 16);
  assert.equal(evidencePage(Array(9).fill(full), 0).length, 8);
  assert.deepEqual(evidencePage(['first', 'second'], 1), ['second']);
  assert.throws(() => evidencePage([`${full}x`], 0));
});

test('a cleared session still reports a refused pin', async (t) => {
  const ctx = await setup();
  ctx.route.home.fingerprint = '9'.repeat(64);
  const connect = (url, settings) => {
    const client = ctx.options.connect(url, settings);
    const { open } = client;
    client.open = async () => {
      try {
        await open();
      } finally {
        client.protection = null;
      }
    };
    return client;
  };
  const nodes = await start(t, ctx, { connect });
  await assert.rejects(nodes.evidence(ctx.route.conversation), {
    code: 'node/key-mismatch',
  });
});

test('a spent token retries with the request digest', async (t) => {
  const ctx = await setup();
  const { route, state, log } = ctx;
  const nodes = await start(t, ctx, { backoff: 0 });
  const token = Buffer.alloc(32).toString('base64url');
  state.evidence = (args) => {
    if (args.token) {
      throw Object.assign(new Error(), { code: 'guest/unavailable' });
    }
    return true;
  };
  await nodes.introduce(route.conversation, { text: 'retry', token });
  assert.equal(log[1].request, route.request);
  assert.equal(log.at(-1).text, 'retry');
});

test('an account event during evidence stops the old request', async (t) => {
  const ctx = await setup();
  const nodes = await start(t, ctx);
  ctx.state.evidence = async () => {
    await ctx.alice.add('b');
    return true;
  };
  await assert.rejects(
    nodes.introduce(ctx.route.conversation, { text: 'accept' }),
    { code: 'guest/unavailable' },
  );
  assert.equal(ctx.log.length, 1);
});

test('a refused answer does not delay a fresh link', async (t) => {
  const ctx = await setup();
  const { route, clients, log } = ctx;
  const nodes = await start(t, ctx);
  await nodes.evidence(route.conversation);
  clients[0].api.protected.introduce = async () => {
    throw Object.assign(new Error(), { code: 'guest/unavailable' });
  };
  await assert.rejects(nodes.introduce(route.conversation, { text: 'late' }));
  route.request = 'b'.repeat(64);
  const token = Buffer.alloc(32).toString('base64url');
  await nodes.introduce(route.conversation, { text: 'fresh', token });
  assert.equal(log.at(-2).token, token);
  assert.equal(log.at(-1).text, 'fresh');
});

test('a new invitation can replace expired evidence', async (t) => {
  const ctx = await setup();
  const nodes = await start(t, ctx, { backoff: 0 });
  const { route, log, clients } = ctx;
  const { conversation } = route;
  await nodes.evidence(conversation);
  clients[0].api.protected.introduce = async () => {
    throw Object.assign(new Error(), { code: 'guest/unavailable' });
  };
  const token = Buffer.alloc(32).toString('base64url');
  const introduce = () =>
    nodes.introduce(conversation, { text: 'new request', token });
  await assert.rejects(introduce());
  await introduce();
  assert.equal(log[1].after, 0);
  assert.equal(log[1].token, token);
});

test('an idle evidence check keeps the right guest session', async (t) => {
  const ctx = await setup();
  const { route, clients, options } = ctx;
  const first = route.conversation;
  const peer = 'd'.repeat(64);
  const second = ctx.lib.ids.conversationIdOf(route.userId, peer);
  const other = {
    ...route,
    conversation: second,
    peer,
    request: 'b'.repeat(64),
  };
  options.route = (id) => (id === first ? route : other);
  const nodes = await start(t, ctx, { idle: 500 });
  await nodes.call(first, 'chats/mark', { op: 'one' });
  await nodes.evidence(second);
  assert.equal(nodes.state(first).connected, true);
  assert.equal(nodes.state(second).connected, false);
  nodes.close(first);
  assert.equal(clients[0].active, false);
});

test('close also cancels the first call before it starts', async (t) => {
  const ctx = await setup();
  const nodes = await start(t, ctx);
  const { conversation } = ctx.route;
  const call = nodes.call(conversation, 'chats/mark', { op: 'one' });
  nodes.close(conversation);
  await assert.rejects(call, { code: 'guest/unavailable' });
  assert.equal(ctx.clients.length, 0);
});

test('only losing the right closes a session after a refusal', async (t) => {
  const ctx = await setup();
  const nodes = await start(t, ctx);
  const id = ctx.route.conversation;
  const send = () => nodes.call(id, 'chats/mark', { op: 'test' });
  for (const code of [
    'entry/target',
    'chats/rate',
    'chats/conflict',
    'signal/offline',
    'call/rate',
    'blob/busy',
    'guest/unavailable',
  ]) {
    ctx.state.mark = () => {
      throw Object.assign(new Error(), { code });
    };
    await assert.rejects(send(), { code });
    const lost = code === 'guest/unavailable';
    assert.equal(nodes.state(id).connected, !lost);
    assert.equal(nodes.state(id).retry > 0, lost);
  }
  assert.equal(ctx.log.filter((op) => op === 'login').length, 1);
});

test('four sessions per home, idle sessions go first', async (t) => {
  const ctx = await setup();
  const { route, clients, lib } = ctx;
  const routes = new Map();
  for (const digit of '12345') {
    const peer = digit.repeat(64);
    const conversation = lib.ids.conversationIdOf(peer, route.userId);
    routes.set(conversation, { ...route, conversation, peer });
  }
  ctx.options.route = (id) => routes.get(id);
  const nodes = await start(t, ctx, { idle: 1000 });
  const [first, second] = routes.keys();
  const release = nodes.hold(first, () => {});
  for (const id of routes.keys()) {
    await nodes.call(id, 'signal/send', {});
  }
  assert.equal(nodes.state(first).connected, true);
  assert.equal(nodes.state(second).connected, false);
  assert.equal(clients.filter((c) => c.active).length, 4);
  const holds = [...routes.keys()]
    .slice(2)
    .map((id) => nodes.hold(id, () => {}));
  await assert.rejects(nodes.call(second, 'signal/send', {}), {
    code: 'guest/busy',
  });
  assert.equal(nodes.state(second).retry, 0);
  release();
  await nodes.call(second, 'signal/send', {});
  assert.equal(nodes.state(first).connected, false);
  for (const done of holds) done();
});

test('a held session reports events and loss until released', async (t) => {
  const ctx = await setup();
  const id = ctx.route.conversation;
  const nodes = await start(t, ctx);
  const events = [];
  const release = nodes.hold(id, (name, data) => events.push([name, data]));
  await nodes.call(id, 'signal/send', {});
  const [client] = ctx.clients;
  await require('node:timers/promises').setTimeout(50);
  assert.equal(client.active, true);
  client.api.signal.emit('message', 1);
  ctx.state.route = { ...ctx.route, deviceId: '0'.repeat(64) };
  client.api.call.emit('state', 'wrong device');
  ctx.state.route = ctx.route;
  client.api.call.emit('state', 2);
  client.emit('close');
  release();
  client.api.call.emit('state', 3);
  assert.deepEqual(events, [
    ['signal/message', 1],
    ['call/state', 2],
    ['close', undefined],
  ]);
  assert.ok(nodes.state(id).retry);
});

test('signals pass a pending request on the same login', async (t) => {
  const ctx = await setup();
  const nodes = await start(t, ctx);
  const id = ctx.route.conversation;
  const waiting = Promise.withResolvers();
  ctx.state.mark = () => waiting.promise;
  const mark = nodes.call(id, 'chats/mark', {});
  const signal = nodes.call(id, 'signal/send', {});
  try {
    assert.equal(await signal, true);
    assert.equal(ctx.clients.length, 1);
  } finally {
    waiting.resolve();
    await mark;
  }
});

test('only the holding tab hears and controls a guest call', async () => {
  const { createGuestRoutes } = await import(`${STATIC}mesh-routes.js`);
  const ctx = await setup();
  const { conversation, deviceId, peer } = ctx.route;
  const chat = `direct:${conversation}`;
  const endpoint = `${deviceId}:tab`;
  const routes = createGuestRoutes();
  const nodes = routes.createNodes(ctx.options);
  const api = routes.api(nodes);
  const tab = () => ({ client: new EventEmitter() });
  const owner = tab();
  const other = tab();
  const seen = [];
  owner.client.on('direct/signal', (data) => seen.push(data));
  owner.client.on('direct/call', (data) => seen.push(data));
  const data = { protocol: 'xxii:mesh', kind: 'knock' };
  const knock = { scope: chat, to: peer, data };
  await api.signal(knock, owner);
  await assert.rejects(api.signal(knock, other));
  const [client] = ctx.clients;
  const from = 'd'.repeat(64);
  const reply = { scope: chat, userId: peer, from };
  client.api.signal.emit('message', reply);
  client.api.signal.emit('message', { scope: 'wrong', userId: peer });
  assert.equal(seen.length, 1);
  const linked = [{ deviceId: from, userId: peer }];
  routes.linked(other.client, linked);
  assert.equal(owner.client.listenerCount('close'), 1);
  routes.linked(owner.client, linked);
  assert.equal(owner.client.listenerCount('close'), 0);
  const call = 'ours';
  const state = {
    call,
    chat,
    participants: [{ endpoint, peer: ctx.route.userId }],
  };
  const start = { conversation, method: 'start', args: { chat, endpoint } };
  client.api.call.start = async () => ({
    state: { ...state, participants: [] },
  });
  await assert.rejects(api.dial(start, owner), { code: 'guest/unavailable' });
  client.api.call.start = async () => ({ state });
  await api.dial(start, owner);
  client.api.call.emit('state', state);
  client.api.call.emit('state', { ...state, call: 'other' });
  assert.equal(seen.length, 2);
  const dial = (method, context) =>
    api.dial({ conversation, method, args: { call, endpoint } }, context);
  await assert.rejects(dial('end', other));
  await assert.rejects(dial('host', owner));
  client.api.call.ping = () => true;
  const wrong = { call, endpoint: 'different' };
  await assert.rejects(
    api.dial({ conversation, method: 'ping', args: wrong }, owner),
    { code: 'guest/unavailable' },
  );
  client.api.call.emit('ended', { call });
  assert.equal(seen.length, 3);
  await assert.rejects(dial('ping', owner));
  const ended = [];
  client.api.call.end = async (args) => ended.push(args);
  await api.dial(start, owner);
  owner.client.emit('close');
  await require('node:timers/promises').setImmediate();
  assert.deepEqual(ended, [{ call }]);
  await api.dial(start, other);
  const lost = [];
  other.client.on('direct/call', (event) => lost.push(event));
  client.emit('close');
  assert.deepEqual(lost, [{ name: 'ended', data: { call, by: '' } }]);
  nodes.close();
});

test('failed sign-ins close their connections on every try', async (t) => {
  const ctx = await setup();
  const { clients, route } = ctx;
  const connect = (url, options) => {
    const client = ctx.options.connect(url, options);
    client.api.auth.authenticate = () => {
      throw Object.assign(new Error(), { code: 'auth/denied' });
    };
    return client;
  };
  const nodes = await start(t, ctx, { connect, backoff: 0 });
  for (let i = 1; i <= 2; i++) {
    await assert.rejects(nodes.call(route.conversation, 'signal/send', {}));
    assert.equal(clients.length, i);
    assert.equal(clients.at(-1).active, false);
  }
});

test('a rejected pin wins over the close during the handshake', async (t) => {
  const ctx = await setup();
  ctx.route.home.fingerprint = '9'.repeat(64);
  const connect = (url, options) => {
    const client = ctx.options.connect(url, options);
    const open = client.open;
    client.open = async () => {
      try {
        await open();
      } finally {
        client.emit('close');
      }
    };
    return client;
  };
  const nodes = await start(t, ctx, { connect });
  const id = ctx.route.conversation;
  await assert.rejects(nodes.evidence(id), { code: 'node/key-mismatch' });
  assert.equal(nodes.state(id).code, 'node/key-mismatch');
});

test('an introduction refusal does not lose the connection', async (t) => {
  const ctx = await setup();
  const id = ctx.route.conversation;
  const nodes = await start(t, ctx);
  await nodes.evidence(id);
  ctx.clients[0].api.protected.introduce = async () => {
    throw Object.assign(new Error(), { code: 'conversation/quota' });
  };
  await assert.rejects(nodes.introduce(id, { text: 'accept' }), {
    code: 'conversation/quota',
  });
  assert.equal(nodes.state(id).connected, true);
  assert.equal(nodes.state(id).retry, 0);
});

test('a file uses only the guest session of the refused append', async (t) => {
  const ctx = await setup();
  const nodes = await start(t, ctx);
  const { conversation } = ctx.route;
  const upload = (task) => nodes.upload(conversation, task);
  const unavailable = { code: 'guest/unavailable' };
  await assert.rejects(upload(assert.fail), unavailable);
  await nodes.call(conversation, 'chats/mark', { op: 'first' });
  await upload(async (connection) => {
    assert.equal(connection(), ctx.clients[0]);
    ctx.state.route = null;
    assert.equal(connection(), null);
  });
  await assert.rejects(upload(assert.fail), unavailable);
});

test('an upload shares the session and its access checks', async (t) => {
  const ctx = await setup();
  const nodes = await start(t, ctx);
  const id = ctx.route.conversation;
  await nodes.call(id, 'chats/mark', {});
  ctx.clients[0].api.call.ping = async () => true;
  for (const code of ['blob/busy', 'guest/unavailable']) {
    const upload = nodes.upload(id, async (connection) => {
      assert.equal(connection(), ctx.clients[0]);
      await nodes.call(id, 'call/ping', {});
      throw Object.assign(new Error(), { code });
    });
    await assert.rejects(upload, { code });
    const lost = code === 'guest/unavailable';
    assert.equal(nodes.state(id).connected, !lost);
    assert.equal(nodes.state(id).retry > 0, lost);
  }
});
