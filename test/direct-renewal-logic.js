'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/account-build.js');
const { openProductStorage } = require('./fixtures/multi-device/storage.js');

const STATIC = '../application/static/';

const home = {
  endpoint: 'https://home.example',
  fingerprint: 'a'.repeat(64),
  replica: crypto.randomUUID(),
};

const coded = (code) => Object.assign(new Error(code), { code });

const createNode = (ctx) => {
  const { record } = ctx.lib;
  const table = new Map();
  const counts = { exists: 0 };
  const lookup = async (userId, seq) => {
    const user = ctx.users.get(userId);
    if (!user || !seq) return user?.state() ?? null;
    return ctx.lib.list.replay(user.texts().slice(0, seq));
  };
  const verify = (text, kind, request) =>
    record.verifyRecord({ text, kind, lookup, request }).catch(() => {
      throw coded('conversation/invalid');
    });
  const taken = () => {
    counts.exists++;
    throw coded('conversation/exists');
  };
  const store = (seen, accept = null) => {
    const { conversation, userId, peer, digest, text } = seen;
    const entry = { conversation, request: text, accept, created: ++ctx.clock };
    table.set(conversation, { ...entry, from: userId, to: peer, digest });
  };
  const transportOf = (userId) => ({
    request: async ({ text }) => {
      const seen = await verify(text, 'request');
      if (seen.userId !== userId) throw coded('conversation/forbidden');
      const known = table.get(seen.conversation);
      if (known?.request === text) return { status: 'duplicate' };
      if (known) taken();
      store(seen);
      await ctx.after.get(userId)?.();
      return { status: 'stored' };
    },
    accept: async ({ text }) => {
      const body = record.readRecord(text, 'accept');
      const entry = table.get(body.conversation);
      if (entry?.to !== userId) throw coded('conversation/unknown');
      const request = await verify(entry.request, 'request');
      await verify(text, 'accept', request);
      if (entry.accept === text) return { status: 'duplicate' };
      if (entry.accept !== null) taken();
      entry.accept = text;
      return { status: 'stored' };
    },
    policy: async ({ text }) => {
      const body = record.readRecord(text, 'policy');
      const entry = table.get(body.conversation);
      if (!entry) throw coded('conversation/unknown');
      const request = await verify(entry.request, 'request');
      await verify(text, 'policy', request);
      if (entry.policy === text) return { revision: entry.revision };
      if ((entry.revision ?? 0) !== body.prior) throw coded('entry/prior');
      entry.policy = text;
      entry.revision = body.prior + 1;
      return { revision: entry.revision };
    },
    admit: async (args) => {
      await ctx.before.get(userId)?.();
      const seen = await verify(args.request, 'request');
      await verify(args.accept, 'accept', seen);
      const known = table.get(seen.conversation);
      const isSame = known?.request === args.request;
      if (isSame && known.accept === args.accept) {
        return { status: 'duplicate' };
      }
      if (known) taken();
      store(seen, args.accept);
      return { status: 'stored' };
    },
    conversations: async ({ after = 0 }) => {
      const all = [...table.values()].filter(
        (entry) => entry.from === userId || entry.to === userId,
      );
      const items = all.map((entry) => ({
        conversation: entry.conversation,
        request: entry.request,
        accept: entry.accept,
        local: entry.local,
        policy: entry.policy ?? null,
        created: entry.created,
        previous: entry.previous,
      }));
      return { items: items.slice(after, after + 64), total: items.length };
    },
  });
  return { table, counts, transportOf };
};

const setup = async () => {
  const lib = await build.load();
  lib.record = await import(`${STATIC}conversation-record.js`);
  lib.direct = await import(`${STATIC}direct-service.js`);
  lib.storage = await import(`${STATIC}protected-storage.js`);
  const users = new Map();
  const create = async (tag) => {
    const user = await build.createUser(lib, `renew-${tag}`);
    users.set(user.userId, user);
    return user;
  };
  const ann = await create('ann');
  const bob = await create('bob');
  const eve = await create('eve');
  await ann.add('b');
  await bob.add('b');
  const ctx = { lib, users, ann, bob, eve, node: null };
  ctx.pairs = new Map();
  ctx.clock = 0;
  ctx.period = 1;
  ctx.before = new Map();
  ctx.after = new Map();
  ctx.node = createNode(ctx);
  return ctx;
};

const serviceOf = async (ctx, user, label, extra = {}) => {
  const device = user.devices[label];
  const storage = extra.storage ? extra.storage : await openProductStorage();
  const via = (name) => (args) => ctx.node.transportOf(user.userId)[name](args);
  const transport = {
    available: () => true,
    request: via('request'),
    accept: via('accept'),
    admit: via('admit'),
    policy: via('policy'),
    conversations: via('conversations'),
  };
  const identity = {
    start: async () => {},
    snapshot: () => ({ state: 'ready', code: '' }),
    api: {
      identity: async () => ({
        userId: user.userId,
        deviceId: device.deviceId,
      }),
    },
    use: async (task) => task({ deviceId: device.deviceId, ...device.keys }),
    useAccount: async (task) => task(user),
  };
  const accounts = {
    check: async (ids) =>
      new Map(ids.map((id) => [id, ctx.users.get(id).state()])),
  };
  const errors = [];
  const readPair = async (userId, conversation) => {
    const found = ctx.pairs.get(`${userId}:${conversation}`);
    if (!found || userId !== user.userId) return null;
    const { by, period, pair } = found;
    return ctx.lib.list.isFullAt(user.state(), by, period) ? pair : null;
  };
  const writePair = async (userId, conversation, pair) => {
    const by = device.deviceId;
    const record = { by, period: ctx.period, pair };
    ctx.pairs.set(`${userId}:${conversation}`, record);
  };
  const service = ctx.lib.direct.createDirectService({
    identity,
    storage,
    accounts,
    readPair,
    writePair,
    home: async () => home,
    readList: async (id) => {
      const user = ctx.users.get(id);
      return { texts: user.texts(), state: user.state() };
    },
    transport,
    report: (error) => errors.push(error),
    ...extra,
  });
  await service.start();
  const held = async (peer) => {
    const state = ctx.lib.storage.createScopeState(
      storage,
      user.userId,
      'direct',
    );
    const saved = await state.read('conversations');
    return saved.items.find((item) => item.peer === peer.userId);
  };
  return {
    service,
    storage,
    identity,
    errors,
    held,
    sync: () => service.syncConversations(),
  };
};

const establish = async (asking, asked, from, to) => {
  await asking.service.api.request({ peer: to.userId });
  await asked.sync();
  await asked.service.api.accept({ peer: from.userId });
  await asking.sync();
};

const moveBoth = async (ctx, removed) => {
  const { ann, bob } = ctx;
  const ann1 = await serviceOf(ctx, ann, 'a');
  const bob1 = await serviceOf(ctx, bob, 'a');
  await establish(ann1, bob1, ann, bob);
  const ann2 = await serviceOf(ctx, ann, 'b');
  const bob2 = await serviceOf(ctx, bob, 'b');
  await ann2.sync();
  await bob2.sync();
  for (const user of removed) {
    await user.handOver('b');
    await user.remove('a');
  }
  ctx.node = createNode(ctx);
  return { ann1, bob1, ann2, bob2 };
};

const checkPair = async (ctx, sides, signers) => {
  const { ann, bob } = ctx;
  const [annSide, bobSide] = sides;
  const mine = await annSide.held(bob);
  const theirs = await bobSide.held(ann);
  assert.equal(mine.state, 'open');
  assert.equal(theirs.state, 'open');
  assert.equal(mine.renewal, null);
  assert.equal(theirs.renewal, null);
  assert.equal(mine.request.text, theirs.request.text);
  assert.equal(mine.accept.text, theirs.accept.text);
  assert.equal(mine.request.by, signers[0].deviceId);
  assert.equal(mine.accept.by, signers[1].deviceId);
  const [stored] = ctx.node.table.values();
  assert.equal(stored.conversation, mine.conversation);
  assert.equal(stored.request, mine.request.text);
  assert.equal(stored.accept, mine.accept.text);
};

test('a removed requesting device: the chat is asked again', async () => {
  const ctx = await setup();
  const { ann, bob } = ctx;
  const { bob1, ann2 } = await moveBoth(ctx, [ann]);
  const before = await ann2.held(bob);
  await ann2.sync();
  const waiting = await ann2.held(bob);
  assert.equal(waiting.request.text, before.request.text);
  assert.equal(waiting.renewal.mine, true);
  assert.equal(waiting.renewal.request.by, ann.devices.b.deviceId);
  await bob1.sync();
  await ann2.sync();
  const signers = [ann.devices.b, bob.devices.a];
  await checkPair(ctx, [ann2, bob1], signers);
  assert.equal(waiting.conversation, before.conversation);
  assert.deepEqual(ann2.errors, []);
  assert.deepEqual(bob1.errors, []);
});

test('both signing devices removed: present devices renew', async () => {
  const ctx = await setup();
  const { ann, bob } = ctx;
  const { ann2, bob2 } = await moveBoth(ctx, [ann, bob]);
  await ann2.sync();
  await bob2.sync();
  await ann2.sync();
  await checkPair(ctx, [ann2, bob2], [ann.devices.b, bob.devices.b]);
  assert.equal(ctx.node.counts.exists, 0);
});

test('both sides renew at once and settle on one pair', async () => {
  const ctx = await setup();
  const { ann, bob } = ctx;
  const { ann2, bob2 } = await moveBoth(ctx, [ann, bob]);
  let open = null;
  const asked = new Promise((resolve) => {
    open = resolve;
  });
  ctx.before.set(bob.userId, () => asked);
  ctx.after.set(ann.userId, () => open());
  await Promise.all([bob2.sync(), ann2.sync()]);
  await ann2.sync();
  assert.equal(ctx.node.counts.exists, 1);
  await checkPair(ctx, [ann2, bob2], [ann.devices.b, bob.devices.b]);
  assert.deepEqual(bob2.errors, []);
});

test('no answer to a blocked contact or before blocks are read', async () => {
  const ctx = await setup();
  const { ann, bob } = ctx;
  const ann1 = await serviceOf(ctx, ann, 'a');
  let ready = true;
  const bob1 = await serviceOf(ctx, bob, 'a', { blocksReady: () => ready });
  await establish(ann1, bob1, ann, bob);
  const ann2 = await serviceOf(ctx, ann, 'b');
  await ann2.sync();
  await bob1.service.api.block({ peer: ann.userId });
  await ann.handOver('b');
  await ann.remove('a');
  ctx.node = createNode(ctx);
  await ann2.sync();
  await bob1.sync();
  const [stored] = ctx.node.table.values();
  assert.equal(stored.accept, null);
  const blocked = await bob1.held(ann);
  assert.equal(blocked.renewal.mine, false);
  assert.equal(blocked.renewal.accept, null);
  ready = false;
  await bob1.service.api.unblock({ peer: ann.userId });
  await bob1.service.blocksChanged();
  assert.equal(stored.accept, null);
  ready = true;
  await bob1.service.blocksChanged();
  await ann2.sync();
  await checkPair(ctx, [ann2, bob1], [ann.devices.b, bob.devices.a]);
});

test('a request of a stranger waits for the person', async () => {
  const ctx = await setup();
  const { ann, bob, eve } = ctx;
  const ann1 = await serviceOf(ctx, ann, 'a');
  const bob1 = await serviceOf(ctx, bob, 'a');
  const eve1 = await serviceOf(ctx, eve, 'a');
  await establish(ann1, bob1, ann, bob);
  await eve1.service.api.request({ peer: bob.userId });
  await bob1.sync();
  const asked = await bob1.held(eve);
  assert.equal(asked.state, 'incoming');
  assert.equal(asked.accept, null);
  assert.equal(asked.renewal, null);
  const stored = ctx.node.table.get(asked.conversation);
  assert.equal(stored.accept, null);
  const contact = await bob1.held(ann);
  assert.equal(contact.renewal, null);
});

const foreign = {
  ...home,
  endpoint: 'https://other.example',
  fingerprint: 'b'.repeat(64),
  replica: crypto.randomUUID(),
};

const twoNodes = async (t) => {
  const ctx = await setup();
  const { ann, bob, lib } = ctx;
  const { record } = lib;
  const lookup = build.lookupOf(ann, bob);
  const calls = [];
  const invites = new Map();
  const policies = [];
  const clients = [];
  const side = (user, own) => {
    const node = createNode(ctx);
    const local = node.transportOf(user.userId);
    const state = { online: true, node, own, user, lost: '', blocked: false };
    state.session = 1;
    state.lock = new AbortController();
    const sent = (kind, reply) => {
      if (state.lost === kind) {
        state.lost = '';
        throw coded('sync/offline');
      }
      return reply;
    };
    const transport = {
      ...local,
      available: () => state.online,
      invite: async ({ hash }) => {
        const expires = Date.now() + 7 * 86400000;
        invites.set(hash, expires);
        return sent('invite', { expires });
      },
      withdraw: async ({ hash }) => {
        if (!invites.delete(hash)) throw coded('conversation/unknown');
        return sent('withdraw', true);
      },
      request: async ({ text, local: conditional }) => {
        const request = await record.verifyRecord({
          text,
          kind: 'request',
          lookup,
        });
        assert.deepEqual(request.home, state.own);
        assert.deepEqual(request.peerHome, state.other.own);
        await record.verifyRecord({
          text: conditional,
          kind: 'accept',
          request,
          local: true,
          lookup,
        });
        const id = request.conversation;
        const before = node.table.get(id);
        const replace = before?.accept && before.request !== text;
        if (replace) node.table.delete(id);
        const result = await local.request({ text });
        const entry = node.table.get(id);
        entry.local = conditional;
        if (replace) entry.previous = before;
        return sent('request', result);
      },
      accept: async (args) => {
        const result = await local.accept(args);
        delete node.table.get(JSON.parse(args.text).conversation).previous;
        return sent('accept', result);
      },
      drop: async ({ conversation, request }) => {
        const entry = node.table.get(conversation);
        if (entry?.accept || (request && request !== entry?.digest)) {
          throw coded('conversation/exists');
        }
        const before = node.table.get(conversation)?.previous;
        if (before) node.table.set(conversation, before);
        else node.table.delete(conversation);
        return sent('drop', { status: 'dropped' });
      },
      policy: async (args) => {
        policies.push(args.text);
        return sent('policy', await local.policy(args));
      },
    };
    const createNodes = ({ route, onKey }) => {
      state.onKey = onKey;
      state.route = route;
      return {
        state: () => ({}),
        close: (id) => {
          state.closed = id;
        },
        call: async (id) => {
          onKey(id, false);
          throw coded('node/key-mismatch');
        },
        evidence: async (id) => {
          assert.deepEqual(route(id).home, state.other.own);
          calls.push({ evidence: user.texts(), id });
        },
        introduce: async (id, args) => {
          assert.deepEqual(route(id, true).home, state.other.own);
          calls.push(args);
          if (state.other.unreachable) throw coded('sync/offline');
          const table = state.other.node.table;
          const entry = table.get(id);
          const { text, token } = args;
          if (token) {
            const request = await record.verifyRecord({
              text,
              kind: 'request',
              lookup,
            });
            const hash = lib.canonical.b64u(
              await lib.suite.sha256(lib.canonical.unb64u(token)),
            );
            if (entry?.request !== text) {
              const crossed =
                entry?.local && !entry.accept && user.userId < request.peer;
              if (
                (entry && !entry.accept && !crossed) ||
                !invites.delete(hash)
              ) {
                throw coded('guest/unavailable');
              }
              table.set(id, {
                conversation: id,
                request: text,
                accept: null,
                from: user.userId,
                to: request.peer,
                digest: request.digest,
                created: ++ctx.clock,
                previous: entry?.accept ? entry : entry?.previous,
              });
            }
          } else if (entry?.digest !== JSON.parse(text).request) {
            throw coded('guest/unavailable');
          } else if (entry.accept !== text) {
            const request = await record.verifyRecord({
              text: entry.request,
              kind: 'request',
              lookup,
            });
            await record.verifyRecord({
              text,
              kind: 'accept',
              request,
              lookup,
            });
            entry.accept = text;
            delete entry.previous;
          }
          return sent('introduce', true);
        },
      };
    };
    const open = async (storage, label = 'a') => {
      const kept = storage ? storage : await openProductStorage();
      const client = await serviceOf(ctx, user, label, {
        transport,
        createNodes,
        signal: state.lock.signal,
        session: () => state.session,
        home: async () => state.own,
        isBlocked: () => state.blocked,
        blocksReady: () => !state.loading,
        storage: kept,
      });
      clients.push(client);
      await client.sync();
      Object.assign(state, client, client.service.api);
    };
    return Object.assign(state, { open, transport });
  };
  const a = side(ann, home);
  const b = side(bob, foreign);
  a.other = b;
  b.other = a;
  t.after(async () => {
    for (const client of clients) await client.service.stop();
  });
  await a.open();
  await b.open();
  const ask = async () => {
    const invite = await b.invite();
    const { peer } = await a.inspect({ link: invite.link });
    assert.equal(peer, bob.userId);
    await a.request({ link: invite.link });
    return invite;
  };
  const accept = async () => {
    await b.sync();
    assert.equal((await b.list())[0].state, 'incoming');
    await b.accept({ peer: ann.userId });
    await a.sync();
    assert.equal((await a.list())[0].state, 'open');
  };
  return { a, b, ask, accept, calls, policies, invites, ...ctx };
};

test('a retry repeats the text and forgets the token', async (t) => {
  const { a, b, ann, bob, ask, accept, calls, lib } = await twoNodes(t);
  a.lost = 'introduce';
  const { link, hash } = await ask();
  const first = calls[0];
  assert.ok(first.token && link);
  const nonce = await lib.record.invitationNonce(hash);
  assert.equal(JSON.parse(first.text).nonce, nonce);
  assert.equal((await a.list())[0].state, 'requested');
  assert.ok(!JSON.stringify(await a.state()).includes(first.token));
  await a.service.stop();
  await a.open(a.storage);
  assert.deepEqual(calls[1], first);
  assert.ok(!JSON.stringify(await a.held(bob)).includes(first.token));
  b.lost = 'introduce';
  await accept();
  await b.sync();
  const answers = calls.filter((call) => call.text && !call.token);
  assert.equal(answers.length, 2);
  assert.deepEqual(answers[0], answers[1]);
  assert.deepEqual((await b.held(ann)).peerHome, home);
  assert.deepEqual((await a.held(bob)).peerHome, foreign);
  const [contact] = await a.list();
  assert.equal(contact.foreign, true);
  assert.equal(a.service.isLocal(contact.chat, bob.userId), false);
  assert.equal(a.service.isLocal(contact.chat, ann.userId), true);
  await ann.add('c');
  await ann.remove('c');
  await a.service.membershipChanged();
  assert.deepEqual(calls.at(-1).evidence, ann.texts());
});

test('withdrawal, offline cancel and decline survive a restart', async (t) => {
  const { a, b, ann, bob, invites, ask } = await twoNodes(t);
  const invite = await b.invite();
  await b.withdraw({ hash: invite.hash });
  assert.equal(invites.size, 0);
  await a.request({ link: invite.link });
  await b.sync();
  assert.deepEqual(await b.list(), []);
  a.online = false;
  await a.cancel({ peer: bob.userId });
  assert.deepEqual(await a.list(), []);
  await a.service.stop();
  a.online = true;
  await a.open(a.storage);
  assert.equal(a.node.table.size, 0);
  await ask();
  await b.sync();
  b.online = false;
  await b.decline({ peer: ann.userId });
  b.online = true;
  await b.service.reconnected();
  assert.equal(b.node.table.size, 0);
});

test('offline policy and a lost reply advance once', async (t) => {
  const { a, bob, ask, accept, policies } = await twoNodes(t);
  await ask();
  await accept();
  const target = { peer: bob.userId };
  const [{ chat }] = await a.list();
  a.online = false;
  await a.block(target);
  assert.equal(a.service.blockOfChat(chat), 'chat/blocked');
  await a.unblock(target);
  assert.equal(a.service.blockOfChat(chat), '');
  await a.service.stop();
  a.online = true;
  a.lost = 'policy';
  await a.open(a.storage);
  await a.sync();
  assert.equal(new Set(policies).size, 2);
  const changes = [...new Set(policies)].map((text) => JSON.parse(text));
  assert.deepEqual(
    changes.map((item) => item.prior),
    [0, 1],
  );
  await a.remove(target);
  await a.sync();
  assert.equal(a.service.mode(chat), 'blocked');
  await assert.rejects(a.unblock(target));
  await assert.rejects(a.request(target));
});

test('a changed account prevents introduction', async (t) => {
  const { a, ask, calls } = await twoNodes(t);
  const original = a.transport.request;
  a.transport.request = async (args) => {
    const reply = await original(args);
    a.identity.api.identity = async () => null;
    return reply;
  };
  await ask().catch(() => {});
  assert.equal(a.node.table.size, 1);
  assert.deepEqual(calls, []);
});

test('pending requests need this home and a live signer', async (t) => {
  const { a, b, ask, ann } = await twoNodes(t);
  a.lost = 'request';
  await ask();
  await a.sync();
  b.own = { ...foreign, replica: crypto.randomUUID() };
  await b.sync();
  assert.deepEqual(await b.list(), []);
  b.own = foreign;
  await ann.handOver('b');
  await ann.remove('a');
  await b.sync();
  assert.deepEqual(await b.list(), []);
});

test('a one-node request waits for the sealed block record', async () => {
  const ctx = await setup();
  let known = false;
  const a = await serviceOf(ctx, ctx.ann, 'a', {
    isBlocked: () => !known,
    isBlockKnown: () => known,
  });
  await a.service.api.request({ peer: ctx.bob.userId });
  assert.equal(ctx.node.table.size, 0);
  known = true;
  await a.service.blocksChanged();
  assert.equal(ctx.node.table.size, 1);
});

test('an answer and a removal wait for the block record', async () => {
  const ctx = await setup();
  const { ann, bob } = ctx;
  const a = await serviceOf(ctx, ann, 'a');
  let known = false;
  const read = [];
  const b = await serviceOf(ctx, bob, 'a', {
    isBlocked: () => !known,
    isBlockKnown: () => known,
    readBlock: async (peer, userId) => {
      read.push([peer, userId]);
      known = true;
    },
  });
  await a.service.api.request({ peer: bob.userId });
  await b.sync();
  const accepted = await b.service.api.accept({ peer: ann.userId });
  assert.equal(accepted.state, 'open');
  assert.deepEqual(read, [[ann.userId, bob.userId]]);
  known = false;
  const removed = await b.service.api.remove({ peer: ann.userId });
  assert.equal(removed.state, 'removed');
  assert.equal(read.length, 2);
});

test('a temporary block while opening the chat clears in the tab', async () => {
  const ctx = await setup();
  const { ann, bob } = ctx;
  const a = await serviceOf(ctx, ann, 'a');
  const b = await serviceOf(ctx, bob, 'a');
  await establish(a, b, ann, bob);
  await a.service.stop();
  let known = false;
  let shown;
  const next = await serviceOf(ctx, ann, 'a', {
    storage: a.storage,
    isBlocked: () => !known,
    isBlockKnown: () => known,
    broadcast: (name, view) => {
      shown = view.conversations?.[0];
    },
  });
  await next.sync();
  assert.equal(shown.blocked, true);
  known = true;
  await next.service.blocksChanged();
  assert.equal(shown.blocked, false);
});

test('expiry clears the token offline', async (t) => {
  const { a, ask, bob } = await twoNodes(t);
  a.online = false;
  await ask();
  const { token } = (await a.held(bob)).intro;
  await a.service.stop();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 7 * 86400000 });
  await a.open(a.storage);
  assert.ok(!JSON.stringify(await a.held(bob)).includes(token));
  assert.deepEqual(await a.list(), []);
});

test('a sealed block stops guest work until lifted', async (t) => {
  const { a, ask, accept, calls, policies } = await twoNodes(t);
  await ask();
  await accept();
  const count = calls.length;
  a.blocked = true;
  await a.service.blocksChanged();
  await a.sync();
  assert.equal(calls.length, count);
  a.blocked = false;
  await a.service.blocksChanged();
  assert.deepEqual(
    policies.map((text) => JSON.parse(text).kind),
    ['block', 'unblock'],
  );
  assert.ok(calls.length > count);
});

test('a pending block reaches another device', async (t) => {
  const { b, ask, ann } = await twoNodes(t);
  await ask();
  await b.sync();
  await b.block({ peer: ann.userId });
  await b.service.stop();
  await b.open();
  const [item] = await b.list();
  assert.equal(item.blocked, true);
  await assert.rejects(b.accept({ peer: ann.userId }));
});

test('a lost local reply still clears the token', async (t) => {
  const { a, b, bob } = await twoNodes(t);
  a.own = foreign;
  const { link } = await b.invite();
  const local = a.node.transportOf(a.user.userId);
  let token;
  a.transport.request = async (args) => {
    token = args.token;
    await local.request(args);
    throw coded('sync/offline');
  };
  await a.request({ link });
  assert.ok(token);
  assert.ok(!JSON.stringify(await a.held(bob)).includes(token));
});

test('a lost invitation reply repeats the hash', async (t) => {
  const { b, invites } = await twoNodes(t);
  b.lost = 'invite';
  const { hash } = await b.invite();
  assert.deepEqual([...invites.keys()], [hash]);
});

test('a removal reaches the contact while our node is down', async (t) => {
  const { a, ann, ask, accept, calls } = await twoNodes(t);
  await ask();
  await accept();
  a.online = false;
  await ann.remove('b');
  await a.service.membershipChanged();
  assert.deepEqual(calls.at(-1).evidence, ann.texts());
});

test('an offline acceptance waits for local confirmation', async (t) => {
  const { a, b, ann, ask } = await twoNodes(t);
  await ask();
  await b.sync();
  b.online = false;
  const { chat } = await b.accept({ peer: ann.userId });
  assert.equal(b.service.mode(chat), 'blocked');
  assert.equal(await b.service.peerMembers(chat), null);
  b.online = true;
  await b.sync();
  assert.equal(b.service.mode(chat), 'open');
  await a.sync();
  assert.equal(a.service.mode(chat), 'open');
});

test('a matching answer beats an offline cancellation', async (t) => {
  const { a, b, ann, bob, ask } = await twoNodes(t);
  await ask();
  a.online = false;
  await a.cancel({ peer: bob.userId });
  await b.sync();
  await b.accept({ peer: ann.userId });
  a.online = true;
  await a.sync();
  assert.equal((await a.list())[0]?.state, 'open');
});

test('crossed invitations open one chat without cancelling', async (t) => {
  const { a, b, ann, bob } = await twoNodes(t);
  const [first, second] = await Promise.all([a.invite(), b.invite()]);
  await Promise.all([a.request(second), b.request(first)]);
  await Promise.all([a.sync(), b.sync()]);
  await Promise.all([a.sync(), b.sync()]);
  const mine = await a.held(bob);
  const theirs = await b.held(ann);
  assert.equal(mine.state, 'open');
  assert.equal(theirs.state, 'open');
  assert.equal(mine.request.text, theirs.request.text);
  assert.equal(mine.accept.text, theirs.accept.text);
  const answering = ann.userId < bob.userId ? b : a;
  assert.equal(answering.closed, mine.conversation);
});

test('crossed invitations after removal keep the lower request', async (t) => {
  const { a, b, ann, bob, ask, accept } = await twoNodes(t);
  await ask();
  await accept();
  await a.remove({ peer: bob.userId });
  const [first, second] = await Promise.all([a.invite(), b.invite()]);
  await Promise.all([a.request(second), b.request(first)]);
  await Promise.all([a.sync(), b.sync()]);
  await Promise.all([a.sync(), b.sync()]);
  const mine = await a.held(bob);
  const theirs = await b.held(ann);
  assert.equal(mine.state, 'open');
  assert.equal(theirs.state, 'open');
  assert.equal(mine.accept.text, theirs.accept.text);
  const from = JSON.parse(mine.request.text).userId;
  assert.equal(from, [ann.userId, bob.userId].sort()[0]);
});

test('crossed requests wait for blocks before answering', async (t) => {
  const { a, b, ask, bob } = await twoNodes(t);
  const invite = await a.invite();
  b.online = false;
  await b.request(invite);
  b.online = true;
  b.loading = true;
  await ask();
  await b.sync();
  assert.equal((await b.list())[0].state, 'requested');
  b.loading = false;
  await b.service.blocksChanged();
  await a.sync();
  assert.equal((await a.held(bob)).state, 'open');
});

test('a request already here is accepted only for that home', async (t) => {
  const { a, b, ask, bob } = await twoNodes(t);
  const invite = await a.invite();
  await ask();
  await b.sync();
  await assert.rejects(b.request({ peer: a.user.userId }));
  assert.equal((await b.list())[0].state, 'incoming');
  await b.request(invite);
  await a.sync();
  assert.equal((await a.held(bob)).state, 'open');
});

test('a forged conditional answer stops the introduction', async (t) => {
  const { a, ask, calls } = await twoNodes(t);
  const read = a.transport.conversations;
  a.transport.conversations = async (args) => {
    const page = await read(args);
    for (const item of page.items) item.local = item.request;
    return page;
  };
  await ask();
  assert.deepEqual(calls, []);
});

test('an offline removal cannot undo another device’s block', async (t) => {
  const { a, ann, bob, ask, accept, lib } = await twoNodes(t);
  await ask();
  await accept();
  const entry = await a.held(bob);
  a.online = false;
  await a.remove({ peer: bob.userId });
  const request = {
    ...lib.record.readRecord(entry.request.text, 'request'),
    digest: entry.request.digest,
  };
  const { text } = await lib.record.createPolicy({
    userId: ann.userId,
    deviceId: ann.devices.b.deviceId,
    signPrivate: ann.devices.b.keys.signPrivate,
    request,
    kind: 'block',
    prior: 0,
  });
  await a.transport.policy({ text });
  a.online = true;
  await a.sync();
  await a.sync();
  const item = a.node.table.get(entry.conversation);
  assert.equal(JSON.parse(item.policy).kind, 'block');
  assert.equal(item.revision, 1);
  assert.equal((await a.list())[0].blocked, true);
  assert.equal((await a.list())[0].state, 'open');
});

test('a late acceptance shows how to recover with a new link', async (t) => {
  const { requestStateOf } = await import(`${STATIC}domain-logical.js`);
  const { a, b, ask, accept, bob } = await twoNodes(t);
  await ask();
  await accept();
  const [before] = await a.list();
  const { conversation } = before;
  const old = await a.held(bob);
  await ask();
  await b.sync();
  a.unreachable = true;
  await b.accept({ conversation });
  await a.cancel({ conversation });
  a.unreachable = false;
  await b.sync();
  assert.deepEqual(await a.list(), [before]);
  assert.equal((await a.held(bob)).request.text, old.request.text);
  const [late] = await b.list();
  assert.equal(late.sent, false);
  assert.equal(requestStateOf(late), 'unconfirmed');
  await b.request(await a.invite());
  await a.sync();
  await a.accept({ conversation });
  await b.sync();
  for (const side of [a, b]) {
    const [item] = await side.list();
    assert.equal(item.state, 'open');
    assert.equal(item.sent, true);
    assert.equal(requestStateOf(item), '');
  }
});

for (const issuer of ['remover', 'contact']) {
  test(`the ${issuer} can invite again on two nodes`, async (t) => {
    const ctx = await twoNodes(t);
    const { a, b, ask, accept, ann, bob, pairs, calls } = ctx;
    await ask();
    await accept();
    const old = await a.held(bob);
    const { conversation } = old;
    const key = `${ann.userId}:${conversation}`;
    const oldPair = pairs.get(key);
    const before = { ...a.node.table.get(conversation) };
    const offline = a.storage;
    await a.service.stop();
    await a.open(undefined, 'b');
    const early = issuer === 'contact' ? await b.invite() : null;
    const count = calls.length;
    await a.remove({ conversation });
    await a.sync();
    assert.equal(calls.length, count);
    const removed = { ...a.node.table.get(conversation) };
    const [from, to] = issuer === 'remover' ? [b, a] : [a, b];
    const invite = early ? early : await to.invite();
    await from.request(invite);
    await to.sync();
    assert.equal((await to.list())[0].state, 'incoming');
    to.lost = 'introduce';
    await to.accept({ conversation });
    await to.sync();
    await from.sync();
    const fresh = await a.held(bob);
    assert.notEqual(fresh.request.digest, old.request.digest);
    const nonce = await ctx.lib.record.invitationNonce(invite.hash);
    assert.equal(JSON.parse(fresh.request.text).nonce, nonce);
    for (const side of [a, b]) {
      const [item] = await side.list();
      assert.equal(item.conversation, conversation);
      assert.equal(item.state, 'open');
      assert.equal((await side.held(side.other.user)).hash, undefined);
      const { pair } = pairs.get(`${side.user.userId}:${conversation}`);
      assert.equal(pair.request, fresh.request.digest);
      assert.equal(pair.accept, fresh.accept.digest);
      assert.equal(pair.policy, '');
    }
    await a.open(offline);
    assert.equal((await a.held(bob)).request.text, fresh.request.text);
    await b.open(undefined, 'b');
    assert.equal((await b.held(ann)).request.text, fresh.request.text);
    pairs.set(key, oldPair);
    await a.service.pairsChanged();
    assert.equal(pairs.get(key).pair.request, fresh.request.digest);
    for (const stale of [removed, before]) {
      a.node.table.set(conversation, stale);
      await a.sync();
      const kept = await a.held(bob);
      assert.equal(kept.request.text, fresh.request.text);
      assert.equal(kept.state, 'open');
    }
  });
}

test('an issuer whose node lost the pair can accept again', async (t) => {
  const { a, b, bob, ask, accept } = await twoNodes(t);
  await ask();
  await accept();
  const { conversation } = await a.held(bob);
  const before = await b.list();
  b.node.table.clear();
  await ask();
  await b.sync();
  await b.decline({ conversation });
  await a.cancel({ conversation });
  assert.deepEqual(await b.list(), before);
  await ask();
  await accept();
  const fresh = a.node.table.get(conversation);
  assert.equal(b.node.table.get(conversation).accept, fresh.accept);
});

test('a removed contact can invite from a new node', async (t) => {
  const { a, b, bob, ask, accept } = await twoNodes(t);
  await ask();
  await accept();
  const [before] = await a.list();
  await b.service.stop();
  b.node.table.clear();
  b.own = { ...foreign, replica: crypto.randomUUID() };
  await b.open();
  const invite = await b.invite();
  await assert.rejects(a.request(invite), { code: 'direct/exists' });
  await a.remove(before);
  await a.request(invite);
  await accept();
  const restored = await a.held(bob);
  assert.equal(restored.conversation, before.conversation);
  assert.deepEqual(restored.peerHome, b.own);
});

test('a new device can answer after the old signer leaves', async (t) => {
  const { a, b, ann, bob, ask, accept } = await twoNodes(t);
  await ask();
  await accept();
  await a.remove({ peer: bob.userId });
  await a.service.stop();
  await ann.handOver('b');
  await ann.remove('a');
  await a.open(undefined, 'b');
  await b.request(await a.invite());
  await a.sync();
  assert.equal((await a.list())[0]?.state, 'incoming');
  await a.accept({ peer: bob.userId });
  await b.sync();
  assert.equal((await b.held(ann)).state, 'open');
  assert.equal((await a.held(bob)).accept.by, ann.devices.b.deviceId);
});

test('a bad link and cancellation keep the old chat', async (t) => {
  const { a, b, ask, accept, bob } = await twoNodes(t);
  await ask();
  await accept();
  const [before] = await a.list();
  const old = await a.held(bob);
  const invite = await b.invite();
  await b.withdraw(invite);
  await a.request(invite);
  assert.equal(a.service.mode(before.chat), 'open');
  assert.deepEqual(await a.list(), [before]);
  await a.sync();
  assert.equal(a.node.table.get(before.conversation).request, old.request.text);
  const next = await b.invite();
  a.online = false;
  await a.request(next);
  await a.service.stop();
  await a.open(a.storage);
  assert.equal(a.service.mode(before.chat), 'open');
  await a.cancel(before);
  a.online = true;
  await a.sync();
  assert.deepEqual(await a.list(), [before]);
  assert.equal((await a.held(bob)).request.text, old.request.text);
  assert.equal(a.node.table.get(before.conversation).request, old.request.text);
});

test('the other node stays offline until the link expires', async (t) => {
  const { a, b, ask, accept, bob } = await twoNodes(t);
  await ask();
  await accept();
  const [before] = await a.list();
  const old = await a.held(bob);
  const invite = await b.invite();
  b.unreachable = true;
  await a.request(invite);
  assert.equal(a.service.mode(before.chat), 'open');
  assert.equal(a.route(before.conversation).request, old.request.digest);
  await a.service.stop();
  t.mock.timers.enable({ apis: ['Date'], now: invite.expires });
  await a.open(a.storage);
  assert.deepEqual(await a.list(), [before]);
  assert.equal(a.node.table.get(before.conversation).request, old.request.text);
});

test('a block must be lifted before removal or replacement', async (t) => {
  const { a, b, ask, accept, bob } = await twoNodes(t);
  await ask();
  await accept();
  const target = { peer: bob.userId };
  await a.block(target);
  await assert.rejects(a.remove(target), { code: 'direct/state' });
  await assert.rejects(a.request(await b.invite()));
  assert.equal((await a.list())[0].blocked, true);
});

test('a removal while waiting still cuts the accepted chat', async (t) => {
  const { a, b, ask, accept, bob } = await twoNodes(t);
  await ask();
  await accept();
  const old = await a.held(bob);
  const invite = await b.invite();
  a.online = false;
  await a.request(invite);
  await a.remove({ peer: bob.userId });
  const [item] = await a.list();
  assert.equal(a.service.mode(item.chat), 'blocked');
  a.online = true;
  await a.sync();
  const kept = await a.held(bob);
  assert.equal(kept.request.digest, old.request.digest);
  assert.equal(kept.state, 'removed');
});

test('pending answers are not sent after the requester leaves', async (t) => {
  const { b, ann, ask } = await twoNodes(t);
  await ask();
  await b.sync();
  b.online = false;
  await b.accept({ peer: ann.userId });
  await ann.handOver('b');
  await ann.remove('a');
  b.online = true;
  let sends = 0;
  const accept = b.transport.accept;
  b.transport.accept = (args) => {
    sends++;
    return accept(args);
  };
  await b.sync();
  assert.equal(sends, 0);
  assert.equal((await b.list())[0]?.state === 'open', false);
});

test('a changed session after a local write stops introduction', async (t) => {
  const { a, ask, calls } = await twoNodes(t);
  const send = a.transport.request;
  a.transport.request = async (args) => {
    const reply = await send(args);
    a.transport.request = send;
    a.session++;
    return reply;
  };
  await ask();
  assert.deepEqual(calls, []);
  await a.sync();
  assert.ok(calls[0].token);
});

test('a lock while signing leaves nothing to send', async (t) => {
  const { a, ask, calls } = await twoNodes(t);
  const use = a.identity.use;
  a.identity.use = (task) => {
    a.lock.abort();
    return use(task);
  };
  await assert.rejects(ask(), { code: 'direct/changed' });
  assert.deepEqual(calls, []);
  assert.equal(a.node.table.size, 0);
});

test('lost withdrawal and drop replies settle on reconnect', async (t) => {
  const { a, b, bob, ask, invites } = await twoNodes(t);
  const { hash } = await b.invite();
  b.online = false;
  await b.withdraw({ hash });
  assert.ok(invites.has(hash));
  b.lost = 'withdraw';
  b.online = true;
  await b.sync();
  await b.sync();
  assert.equal(invites.size, 0);
  assert.deepEqual(await b.invitations(), []);
  await ask();
  a.lost = 'drop';
  await a.cancel({ peer: bob.userId });
  await a.sync();
  assert.equal(a.node.table.size, 0);
  assert.deepEqual(await a.list(), []);
});

test('an offline block holds a request before it is sent', async (t) => {
  const { a, ask, bob, calls, policies } = await twoNodes(t);
  a.online = false;
  await ask();
  await a.block({ peer: bob.userId });
  a.online = true;
  await a.sync();
  assert.deepEqual(calls, []);
  assert.deepEqual(policies, []);
  await a.unblock({ peer: bob.userId });
  assert.ok(calls[0].token);
});

test('a late decline does not drop a new request', async (t) => {
  const { a, b, ann, bob, ask } = await twoNodes(t);
  await ask();
  await b.sync();
  const old = await b.held(ann);
  const second = await b.invite();
  b.online = false;
  await b.decline({ peer: ann.userId });
  b.node.table.clear();
  await a.cancel({ peer: bob.userId });
  await a.request(second);
  b.online = true;
  await b.sync();
  const next = await b.held(ann);
  assert.equal(next?.state, 'incoming');
  assert.notEqual(next.request.digest, old.request.digest);
});

test('a new local replica cannot use the old foreign route', async (t) => {
  const { a, ask, accept } = await twoNodes(t);
  await ask();
  await accept();
  const [{ conversation }] = await a.list();
  assert.ok(a.route(conversation));
  a.own = { ...a.own, replica: crypto.randomUUID() };
  await a.sync();
  assert.equal(a.route(conversation), null);
});

test('a mismatching invitation peer cannot redirect a request', async (t) => {
  const { a, b, eve } = await twoNodes(t);
  const { link } = await b.invite();
  await assert.rejects(a.request({ peer: eve.userId, link }), {
    code: 'conversation/invalid',
  });
  assert.deepEqual(await a.list(), []);
});

test('a removed signer no longer prompts for an answer', async (t) => {
  const { ann, b, ask } = await twoNodes(t);
  await ask();
  await b.sync();
  assert.equal((await b.list())[0].state, 'incoming');
  await ann.handOver('b');
  await ann.remove('a');
  await b.sync();
  assert.deepEqual(await b.list(), []);
});

test('a previous identity cannot act on a new invitation', async (t) => {
  const { a, b, ann } = await twoNodes(t);
  const expected = { userId: ann.userId, deviceId: ann.devices.b.deviceId };
  const { link } = await b.invite();
  for (const name of ['request', 'inspect', 'invite', 'invitations']) {
    await assert.rejects(a[name]({ expected, link }), {
      code: 'direct/changed',
    });
  }
  assert.deepEqual(await a.list(), []);
});

test('only a verified open pair releases direct writes', async (t) => {
  const { a, b, ask, accept, ann, bob, eve, lib } = await twoNodes(t);
  const chat = (peer) =>
    `direct:${lib.ids.conversationIdOf(ann.userId, peer.userId)}`;
  assert.equal(a.service.blockOfChat(chat(eve)), 'chat/blocked');
  assert.equal(b.service.blockOfChat(chat(eve)), 'chat/blocked');
  await ask();
  await b.sync();
  assert.equal(a.service.blockOfChat(chat(bob)), 'chat/blocked');
  assert.equal(b.service.blockOfChat(chat(bob)), 'chat/blocked');
  await accept();
  assert.equal(a.service.blockOfChat(chat(bob)), '');
  assert.equal(b.service.blockOfChat(chat(bob)), '');
});

test('removal evidence resumes when blocks finish loading', async (t) => {
  const { a, ann, ask, accept, calls } = await twoNodes(t);
  await ask();
  await accept();
  const count = calls.length;
  a.loading = true;
  await ann.remove('b');
  await a.service.membershipChanged();
  assert.equal(calls.length, count);
  a.loading = false;
  await a.service.blocksChanged();
  assert.deepEqual(calls.at(-1).evidence, ann.texts());
});

test('a new guest call warns on a changed identity', async (t) => {
  const { a, ask, accept } = await twoNodes(t);
  await ask();
  await accept();
  const [{ conversation, chat }] = await a.list();
  const mark = a.service.nodes.call(conversation, 'chats/mark', { chat });
  await assert.rejects(mark, { code: 'node/key-mismatch' });
  assert.equal((await a.state()).last, 'node/key-mismatch');
  await a.sync();
  assert.equal((await a.list())[0].keyChanged, true);
  a.onKey(conversation, true);
  assert.equal((await a.list())[0].keyChanged, false);
  assert.equal((await a.list())[0].state, 'open');
});

test('delivery names the accepted contact replica while offline', async (t) => {
  const { a, b, ask, accept } = await twoNodes(t);
  await ask();
  const [{ chat }] = await a.list();
  assert.equal(a.service.remote(chat), '');
  await accept();
  a.online = false;
  assert.equal(a.service.remote(chat), foreign.replica);
  assert.equal(b.service.remote(chat), home.replica);
  await a.service.stop();
  assert.equal(a.service.remote(chat), '');
});

test('withdrawn service stops delivery even offline', async (t) => {
  const { a, bob, ask, accept } = await twoNodes(t);
  await ask();
  await accept();
  const [{ conversation, chat }] = await a.list();
  assert.ok(a.route(conversation));
  const current = a.service;
  const paused = current.serving(false);
  assert.equal(a.route(conversation), null);
  assert.equal(current.blockOfChat(chat), 'chat/blocked');
  assert.equal(await current.isPeerBlocked(bob.userId), true);
  await paused;
  a.online = false;
  await current.stop();
  await a.open(a.storage);
  assert.equal(a.route(conversation), null);
  await a.service.serving(true);
  assert.ok(a.route(conversation));
  assert.equal(a.service.blockOfChat(chat), '');
  assert.equal(await a.service.isPeerBlocked(bob.userId), false);
});

test('a guest route survives an offline worker restart at home', async (t) => {
  const { a, ask, accept } = await twoNodes(t);
  await ask();
  await accept();
  const [{ conversation }] = await a.list();
  a.online = false;
  await a.service.stop();
  await a.open(a.storage);
  assert.deepEqual(a.route(conversation)?.home, foreign);
});

const signedBy = async (ctx, user, label, position) => {
  const { record } = ctx.lib;
  const [stored] = ctx.node.table.values();
  const body = record.readRecord(stored.request, 'request');
  const request = { body, digest: await record.digestOf(stored.request) };
  const device = user.devices[label];
  const signer = {
    userId: user.userId,
    deviceId: device.deviceId,
    signPrivate: device.keys.signPrivate,
    request,
  };
  const accept = (extra) => record.createAccept({ ...signer, home, ...extra });
  const policy = (kind, prior = 0) =>
    record.createPolicy({ ...signer, kind, prior });
  return { stored, accept: () => accept(position), policy };
};

const pairKey = (ctx, user) => {
  const [stored] = ctx.node.table.values();
  return `${user.userId}:${stored.conversation}`;
};

test('a removed device opens, unblocks and removes nobody', async () => {
  const ctx = await setup();
  const { ann, bob, eve } = ctx;
  const position = { seq: ann.state().seq, head: ann.state().head };
  const eve1 = await serviceOf(ctx, eve, 'a');
  await eve1.service.api.request({ peer: ann.userId });
  await ann.handOver('b');
  await ann.remove('a');
  const lost = await signedBy(ctx, ann, 'a', position);
  lost.stored.accept = (await lost.accept()).text;
  const ann2 = await serviceOf(ctx, ann, 'b');
  await ann2.sync();
  assert.deepEqual(await ann2.service.api.list(), []);
  assert.deepEqual(ann2.errors, []);
  ctx.node = createNode(ctx);
  const bob1 = await serviceOf(ctx, bob, 'a');
  await establish(ann2, bob1, ann, bob);
  await ann2.service.api.block({ peer: bob.userId });
  const key = pairKey(ctx, ann);
  const kept = ctx.pairs.get(key);
  const [stored] = ctx.node.table.values();
  const fresh = await serviceOf(ctx, ann, 'b');
  for (const kind of ['unblock', 'remove']) {
    const forged = await (await signedBy(ctx, ann, 'a')).policy(kind, 1);
    Object.assign(stored, { policy: forged.text, revision: 2 });
    for (const side of [fresh, ann2]) {
      await side.sync();
      const [shown] = await side.service.api.list();
      assert.equal(shown.blocked, true, kind);
      assert.equal(shown.state, 'open', kind);
      assert.deepEqual(side.errors, []);
    }
  }
  assert.equal(ctx.pairs.get(key), kept);
});

test('a link or signed home into the own network is refused', async () => {
  const ctx = await setup();
  const { ann, bob, lib } = ctx;
  const invitation = await import(`${STATIC}contact-invitation.js`);
  const inner = { ...home, endpoint: 'https://192.168.1.1' };
  const ann1 = await serviceOf(ctx, ann, 'a');
  await ann1.sync();
  const token = Buffer.alloc(32, 2).toString('base64url');
  const expires = Date.now() + 3600000;
  const data = { v: 3, userId: bob.userId, home: inner, token, expires };
  const link = invitation.invitationLink(data);
  for (const name of ['inspect', 'request']) {
    await assert.rejects(ann1.service.api[name]({ link }), {
      code: 'conversation/invalid',
    });
  }
  const lan = { ...home, endpoint: 'https://10.0.0.2' };
  const local = await serviceOf(ctx, ann, 'b', { home: async () => lan });
  const seen = await local.service.api.inspect({ link });
  assert.equal(seen.endpoint, inner.endpoint);
  const device = bob.devices.a;
  const made = await lib.record.createRequest({
    userId: bob.userId,
    deviceId: device.deviceId,
    signPrivate: device.keys.signPrivate,
    home: inner,
    peerHome: home,
    peer: ann.userId,
    seq: bob.state().seq,
    head: bob.state().head,
  });
  const { conversation } = made.body;
  const entry = { conversation, request: made.text, accept: null };
  ctx.node.table.set(conversation, { ...entry, from: bob.userId });
  ctx.node.table.get(conversation).to = ann.userId;
  await ann1.sync();
  assert.deepEqual(await ann1.service.api.list(), []);
  assert.deepEqual(
    ann1.errors.map((error) => error.code),
    ['conversation/home'],
  );
});

test('a new device keeps a pair its own accept names', async () => {
  const ctx = await setup();
  const { ann, bob } = ctx;
  const bob1 = await serviceOf(ctx, bob, 'a');
  const ann1 = await serviceOf(ctx, ann, 'a');
  await establish(bob1, ann1, bob, ann);
  await bob.handOver('b');
  await bob.remove('a');
  await ann.add('c');
  const ann3 = await serviceOf(ctx, ann, 'c');
  await ann3.sync();
  assert.equal((await ann3.held(bob)).state, 'open');
  assert.deepEqual(ann3.errors, []);
});

const opened = async (ctx, user, label, peer) => {
  const side = await serviceOf(ctx, user, label);
  await side.sync();
  assert.equal((await side.held(peer))?.state, 'open', label);
  assert.deepEqual(side.errors, []);
  return side;
};

test('every own device keeps a pair a removed device accepted', async () => {
  const ctx = await setup();
  const { ann, bob } = ctx;
  const bob1 = await serviceOf(ctx, bob, 'a');
  const ann1 = await serviceOf(ctx, ann, 'a');
  await establish(bob1, ann1, bob, ann);
  await ann.handOver('b');
  await ann.remove('a');
  await ann.add('c');
  await opened(ctx, ann, 'b', bob);
  await opened(ctx, ann, 'c', bob);
});

test('own devices keep a pair the contact accepted on a lost one', async () => {
  const ctx = await setup();
  const { ann, bob } = ctx;
  const ann1 = await serviceOf(ctx, ann, 'a');
  const bob1 = await serviceOf(ctx, bob, 'a');
  await establish(ann1, bob1, ann, bob);
  await bob.handOver('b');
  await bob.remove('a');
  await ann.add('c');
  await opened(ctx, ann, 'c', bob);
  await opened(ctx, bob, 'b', ann);
});

test('a recovered account keeps the pairs of its only device', async () => {
  const ctx = await setup();
  const { bob, eve } = ctx;
  const bob1 = await serviceOf(ctx, bob, 'a');
  const eve1 = await serviceOf(ctx, eve, 'a');
  await establish(bob1, eve1, bob, eve);
  await eve.recover('c', [], 2);
  await opened(ctx, eve, 'c', bob);
});

test('a pair waits quietly for the record that vouches for it', async () => {
  const ctx = await setup();
  const { ann, bob } = ctx;
  const bob1 = await serviceOf(ctx, bob, 'a');
  const ann1 = await serviceOf(ctx, ann, 'a');
  await establish(bob1, ann1, bob, ann);
  const key = pairKey(ctx, ann);
  const vouched = ctx.pairs.get(key);
  ctx.pairs.delete(key);
  await ann.handOver('b');
  await ann.remove('a');
  const ann2 = await serviceOf(ctx, ann, 'b');
  await ann2.sync();
  const other = { ...vouched.pair, accept: vouched.pair.request };
  const late = { ...vouched, period: 2 };
  for (const record of [{ ...vouched, pair: other }, late, vouched]) {
    assert.equal(await ann2.held(bob), undefined);
    assert.deepEqual(ann2.errors, []);
    ctx.pairs.set(key, record);
    await ann2.service.pairsChanged();
  }
  assert.equal((await ann2.held(bob)).state, 'open');
  assert.deepEqual(ann2.errors, []);
});

test('a removed contact takes its vouch away', async () => {
  const ctx = await setup();
  const { ann, bob } = ctx;
  const bob1 = await serviceOf(ctx, bob, 'a');
  const ann1 = await serviceOf(ctx, ann, 'a');
  await establish(bob1, ann1, bob, ann);
  const key = pairKey(ctx, ann);
  assert.ok(ctx.pairs.get(key).pair);
  await ann1.service.api.remove({ peer: bob.userId });
  assert.equal(ctx.pairs.get(key).pair, null);
  await ann.handOver('b');
  await ann.remove('a');
  const [stored] = ctx.node.table.values();
  delete stored.policy;
  const ann2 = await serviceOf(ctx, ann, 'b');
  await ann2.sync();
  assert.equal(await ann2.held(bob), undefined);
  assert.deepEqual(ann2.errors, []);
});

test('new devices on both nodes keep a pair of removed devices', async (t) => {
  const { a, b, ann, bob, ask, accept } = await twoNodes(t);
  await ask();
  await accept();
  await b.sync();
  for (const user of [ann, bob]) {
    await user.handOver('b');
    await user.remove('a');
    await user.add('c');
  }
  await a.service.stop();
  await b.service.stop();
  await a.open(undefined, 'c');
  await b.open(undefined, 'c');
  assert.equal((await a.held(bob)).state, 'open');
  assert.equal((await b.held(ann)).state, 'open');
  assert.deepEqual([...a.errors, ...b.errors], []);
});

for (const last of ['block', 'unblock']) {
  test(`a lost device's ${last} reaches a new one`, async () => {
    const ctx = await setup();
    const { ann, bob } = ctx;
    const bob1 = await serviceOf(ctx, bob, 'a');
    const ann1 = await serviceOf(ctx, ann, 'a');
    await establish(bob1, ann1, bob, ann);
    const { api } = ann1.service;
    await api.block({ peer: bob.userId });
    if (last === 'unblock') await api.unblock({ peer: bob.userId });
    await ann.handOver('b');
    await ann.remove('a');
    await ann.add('c');
    const ann3 = await opened(ctx, ann, 'c', bob);
    assert.equal((await ann3.held(bob)).blocked, last === 'block');
  });
}

test('a policy no own device vouches for keeps a contact blocked', async () => {
  const ctx = await setup();
  const { ann, bob } = ctx;
  const bob1 = await serviceOf(ctx, bob, 'a');
  const ann1 = await serviceOf(ctx, ann, 'a');
  await establish(bob1, ann1, bob, ann);
  const key = pairKey(ctx, ann);
  const before = ctx.pairs.get(key);
  await ann1.service.api.block({ peer: bob.userId });
  await ann1.service.api.unblock({ peer: bob.userId });
  ctx.pairs.set(key, before);
  await ann.handOver('b');
  await ann.remove('a');
  await ann.add('c');
  const ann3 = await opened(ctx, ann, 'c', bob);
  assert.equal((await ann3.held(bob)).blocked, true);
  await ann3.service.api.unblock({ peer: bob.userId });
  const kept = await ann3.held(bob);
  assert.equal(kept.blocked, false);
  assert.equal(kept.revision, 3);
  assert.notEqual(ctx.pairs.get(key).pair.policy, before.pair.policy);
  assert.deepEqual(ann3.errors, []);
});

test('a late record lifts the block of a lost policy', async () => {
  const ctx = await setup();
  const { ann, bob } = ctx;
  const bob1 = await serviceOf(ctx, bob, 'a');
  const ann2 = await serviceOf(ctx, ann, 'b');
  await establish(bob1, ann2, bob, ann);
  const ann1 = await serviceOf(ctx, ann, 'a');
  await ann1.sync();
  const key = pairKey(ctx, ann);
  const before = ctx.pairs.get(key);
  await ann1.service.api.block({ peer: bob.userId });
  await ann1.service.api.unblock({ peer: bob.userId });
  const after = ctx.pairs.get(key);
  ctx.pairs.set(key, before);
  await ann.handOver('b');
  await ann.remove('a');
  await ann.add('c');
  const ann3 = await opened(ctx, ann, 'c', bob);
  assert.equal((await ann3.held(bob)).blocked, true);
  ctx.pairs.set(key, after);
  await ann3.service.pairsChanged();
  assert.equal((await ann3.held(bob)).blocked, false);
  assert.deepEqual(ann3.errors, []);
});
