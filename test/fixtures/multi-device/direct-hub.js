'use strict';

const assert = require('node:assert/strict');

const build = require('./personal-build.js');
const fakes = require('./op-store.js');

const { INTERACTIVE } = build;

const { coded } = fakes;

const createHub = (lib, users) => {
  const byId = new Map(users.map((user) => [user.userId, user]));
  const hub = {
    conversations: new Map(),
    scopes: new Map(),
    heads: new Map(),
    talkers: new Map(),
    membership: new Map(),
    pushes: 0,
    log: [],
  };

  const userOf = (device) => device.user;

  const stateOf = async (user) => (await user.store.status()).state;

  const permsOf = async (device) => {
    const entry = (await stateOf(userOf(device))).devices.get(
      device.entry.deviceId,
    );
    if (entry === undefined) throw coded('auth/revoked');
    return entry.perms;
  };

  const scopeOf = (text) => {
    if (!hub.scopes.has(text)) {
      hub.scopes.set(text, { ops: [], keys: new Map(), envelopes: [] });
    }
    return hub.scopes.get(text);
  };

  const authorize = async (device, text, perm) => {
    let parsed;
    try {
      parsed = lib.scopes.parseScope(text);
    } catch {
      throw coded('protected/scope');
    }
    const user = userOf(device);
    const known = hub.conversations.get(parsed.conversation);
    const isOpen = known !== undefined && known.accept !== null;
    const isMine = isOpen && lib.scopes.involves(parsed, user.userId);
    if (parsed.class !== 'direct' || !isMine) {
      throw coded('protected/forbidden');
    }
    const perms = await permsOf(device);
    if (!perm.some((item) => perms.includes(item))) throw coded('auth/denied');
    return { parsed, perms, scope: scopeOf(text) };
  };

  const notifyHead = (text, source) => {
    const scope = scopeOf(text);
    for (const [id, handler] of hub.heads) {
      if (id !== source) {
        handler({ scope: text, head: scope.ops.length, envelopes: true });
      }
    }
  };

  const notifyUser = (userId, data) => {
    for (const [id, item] of hub.talkers) {
      if (item.user === userId) item.handler(data);
      void id;
    }
  };

  hub.users = byId;

  hub.announce = (userId) => {
    for (const handler of hub.membership.values()) {
      handler({ head: '', user: userId });
    }
  };

  hub.transportFor = (device) => {
    const id = device.entry.deviceId;
    const user = userOf(device);
    const transport = {
      online: true,
      available: () => transport.online,
      onHead: (handler) => {
        hub.heads.set(id, handler);
        return () => hub.heads.delete(id);
      },
      onConversation: (handler) => {
        hub.talkers.set(id, { user: user.userId, handler });
        return () => hub.talkers.delete(id);
      },
      onMembership: (handler) => {
        hub.membership.set(id, handler);
        return () => hub.membership.delete(id);
      },
      watch: async () => ({ head: '' }),
    };
    const online = () => {
      if (!transport.online) throw coded('sync/offline');
    };
    transport.subscribe = async ({ scope }) => {
      online();
      const found = await authorize(device, scope, ['read-direct']);
      return {
        source: 'direct-test-hub',
        head: found.scope.ops.length,
        envelopeHead: found.scope.envelopes.length,
      };
    };
    transport.push = async ({ scope, ops = [], envelopes = [] }) => {
      online();
      const found = await authorize(device, scope, ['send-message']);
      hub.pushes++;
      const results = [];
      for (const text of ops) {
        const { header } = lib.operations.readOperation(text);
        const isMine =
          header.userId === user.userId &&
          header.deviceId === id &&
          header.scope === scope;
        if (!isMine) {
          results.push({ status: 'rejected', code: 'protected/user' });
          continue;
        }
        const key = `${header.deviceId}/${header.opId}`;
        const known = found.scope.keys.get(key);
        if (known !== undefined) {
          const status = known.text === text ? 'duplicate' : 'rejected';
          results.push({ status, seq: known.seq });
          continue;
        }
        const seq = found.scope.ops.length + 1;
        found.scope.ops.push({ seq, text });
        found.scope.keys.set(key, { seq, text });
        results.push({ status: 'stored', seq });
      }
      const sent = [];
      for (const text of envelopes) {
        const body = JSON.parse(text);
        const owner = hub.users.get(body.recipientUser);
        const state = owner === undefined ? null : await stateOf(owner);
        const entry = state?.devices.get(body.recipient);
        const isMine = body.userId === user.userId && body.deviceId === id;
        const isFit = entry?.perms.includes('read-direct') === true;
        if (!isMine || !isFit || body.scope !== scope) {
          sent.push({ status: 'rejected', code: 'protected/recipient' });
          continue;
        }
        const known = found.scope.envelopes.find((item) => item.text === text);
        if (known !== undefined) {
          sent.push({ status: 'duplicate', seq: known.seq });
          continue;
        }
        const seq = found.scope.envelopes.length + 1;
        found.scope.envelopes.push({ seq, text, recipient: body.recipient });
        sent.push({ status: 'stored', seq });
      }
      notifyHead(scope, id);
      return {
        ops: results,
        envelopes: sent,
        head: found.scope.ops.length,
        envelopeHead: found.scope.envelopes.length,
      };
    };
    transport.pull = async (args) => {
      online();
      const { scope, after = 0, limit = 64, envelopesAfter = 0 } = args;
      const found = await authorize(device, scope, [
        'read-direct',
        'store-ciphertext',
      ]);
      const canRead = found.perms.includes('read-direct');
      const records = found.scope.ops.filter((item) => item.seq > after);
      const mine = found.scope.envelopes.filter(
        (item) => item.recipient === id && item.seq > envelopesAfter,
      );
      return {
        records: records.slice(0, limit),
        envelopes: canRead ? mine.slice(0, limit) : [],
        head: found.scope.ops.length,
        horizon: 0,
        envelopeHead: found.scope.envelopes.length,
        acks: [],
      };
    };
    transport.history = async ({ after = 0, limit = 64, user: other } = {}) => {
      online();
      await permsOf(device);
      let target = user;
      if (other !== undefined && other !== user.userId) {
        const shared = [...hub.conversations.values()].some(
          (item) =>
            [item.from, item.to].includes(user.userId) &&
            [item.from, item.to].includes(other),
        );
        if (!shared) throw coded('chain/forbidden');
        target = hub.users.get(other);
      }
      const { head } = await target.store.status();
      const all = await target.store.historyTo(head);
      const reply = {
        head,
        total: all.length,
        events: all.slice(after, after + Math.min(limit, 64)),
      };
      if (target !== user) reply.genesis = target.genesis.text;
      return reply;
    };
    transport.announce = async ({ events }) => {
      online();
      await permsOf(device);
      const { head, results, conflict } = await user.store.submitChain(events);
      const learned = results.filter((item) => item.status !== 'duplicate');
      if (learned.length > 0) hub.announce(user.userId);
      return { head, learned: learned.length, conflict: conflict !== null };
    };
    transport.request = async ({ text }) => {
      online();
      const perms = await permsOf(device);
      if (!perms.includes('send-message')) throw coded('auth/denied');
      const resolve = async (userId) => hub.users.get(userId)?.store ?? null;
      const seen = await lib.record.verifyRecord({
        text,
        kind: 'request',
        resolve,
      });
      if (seen.userId !== user.userId || seen.deviceId !== id) {
        throw coded('conversation/forbidden');
      }
      const known = hub.conversations.get(seen.conversation);
      if (known !== undefined) {
        if (known.request === text) return { status: 'duplicate' };
        throw coded('conversation/exists');
      }
      hub.conversations.set(seen.conversation, {
        conversation: seen.conversation,
        from: seen.userId,
        to: seen.peer,
        request: text,
        digest: seen.digest,
        accept: null,
      });
      notifyUser(seen.peer, { conversation: seen.conversation });
      notifyUser(user.userId, { conversation: seen.conversation });
      return { status: 'stored' };
    };
    transport.accept = async ({ text }) => {
      online();
      const perms = await permsOf(device);
      if (!perms.includes('send-message')) throw coded('auth/denied');
      const resolve = async (userId) => hub.users.get(userId)?.store ?? null;
      const record = lib.record.readRecord(text, 'accept');
      const known = hub.conversations.get(record.conversation);
      if (known === undefined || known.to !== user.userId) {
        throw coded('conversation/unknown');
      }
      const request = {
        digest: known.digest,
        userId: known.from,
        peer: known.to,
      };
      const seen = await lib.record.verifyRecord({
        text,
        kind: 'accept',
        resolve,
        request,
      });
      if (seen.deviceId !== id) throw coded('conversation/forbidden');
      if (known.accept !== null) {
        if (known.accept === text) return { status: 'duplicate' };
        throw coded('conversation/exists');
      }
      known.accept = text;
      notifyUser(known.from, { conversation: known.conversation });
      notifyUser(user.userId, { conversation: known.conversation });
      return { status: 'stored' };
    };
    transport.drop = async ({ conversation }) => {
      online();
      const known = hub.conversations.get(conversation);
      const isMine = [known?.from, known?.to].includes(user.userId);
      if (!isMine || known.accept !== null) throw coded('conversation/unknown');
      hub.conversations.delete(conversation);
      return { status: 'dropped' };
    };
    transport.conversations = async ({ after = 0 } = {}) => {
      online();
      await permsOf(device);
      const all = [...hub.conversations.values()].filter((item) =>
        [item.from, item.to].includes(user.userId),
      );
      const items = all.slice(after, after + 64).map((item) => ({
        conversation: item.conversation,
        request: item.request,
        accept: item.accept,
      }));
      return { items, total: all.length };
    };
    return transport;
  };

  return hub;
};

const createDirectDevice = async (lib, hub, user, label, extra = {}) => {
  const device = await build.createDevice(lib, user, label);
  device.timers = fakes.createTimers();
  device.transport = hub.transportFor(device);
  device.changes = [];
  device.direct = (more = {}) =>
    lib.dservice.createDirectService({
      identity: device.identity,
      locks: device.locks,
      storage: device.storage,
      transport: device.transport,
      timers: device.timers,
      now: () => device.timers.clock.now,
      broadcast: (name, data) => device.changes.push({ name, data }),
      report: (error) => device.reports.push(error),
      ...extra,
      ...more,
    });
  return device;
};

const setup = async (more = {}) => {
  const lib = await build.load();
  lib.scopes = await import('../../../application/static/scopes.js');
  const alice = await build.createUser(lib, 'dsv-alice');
  await alice.admit('b', INTERACTIVE);
  await alice.admit('s', ['store-ciphertext'], 'none', 'server');
  const bob = await build.createUser(lib, 'dsv-bob');
  await bob.admit('c', INTERACTIVE);
  const eve = await build.createUser(lib, 'dsv-eve');
  const hub = createHub(lib, [alice, bob, eve]);
  const ctx = { lib, alice, bob, eve, hub, devices: {} };
  const make = async (tag, user, label) => {
    const device = await createDirectDevice(lib, hub, user, label, more);
    ctx.devices[tag] = device;
    return device;
  };
  await make('a', alice, 'a');
  await make('b', alice, 'b');
  await make('s', alice, 's');
  await make('x', bob, 'a');
  await make('c', bob, 'c');
  await make('e', eve, 'a');
  ctx.boot = async (tag, extra) => {
    const device = ctx.devices[tag];
    device.running = device.direct(extra);
    await device.running.start();
    await fakes.settle();
    return device.running;
  };
  return ctx;
};

const converged = (ctx, tags, check) =>
  fakes.until(async () => {
    for (const tag of tags) {
      const isDone = await check(ctx.devices[tag]).catch(() => false);
      if (!isDone) return false;
    }
    return true;
  }, 8000);

const talk = async (ctx) => {
  for (const tag of ['a', 'b', 'x', 'c']) await ctx.boot(tag);
  const { a, x } = ctx.devices;
  await a.running.api.request({ peer: ctx.bob.userId });
  await fakes.until(async () => {
    const list = await x.running.api.list();
    return list.some((item) => item.state === 'incoming');
  });
  await x.running.api.accept({ peer: ctx.alice.userId });
  const ok = await fakes.until(async () => {
    for (const tag of ['a', 'b', 'x', 'c']) {
      const [item] = await ctx.devices[tag].running.api.list();
      if (item?.state !== 'open' || item.keys < 2) return false;
    }
    return true;
  });
  assert.ok(ok);
};

const post = (device, peer, id) =>
  device.running.api.post({
    peer,
    id,
    fields: {
      chat: 'c',
      author: device.user.userId,
      content: id,
      timestamp: 1,
    },
  });

module.exports = {
  ...build,
  INTERACTIVE,
  createHub,
  createDirectDevice,
  setup,
  converged,
  talk,
  post,
  fakes,
};
