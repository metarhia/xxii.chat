'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const hubKit = require('./fixtures/multi-device/direct-hub.js');

const { settle, until } = hubKit.fakes;

const codeOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

const bootAll = async (ctx, tags, mesh) => {
  for (const tag of tags) {
    const sendPeer = mesh?.sendOf(ctx.devices[tag]);
    await ctx.boot(tag, { sendPeer });
  }
};

const keyed = async (ctx, tags = ['a', 'b', 'x', 'c']) => {
  const ok = await until(async () => {
    for (const tag of tags) {
      const [item] = await ctx.devices[tag].running.api.list();
      if (item?.state !== 'open' || item.keys < 2) return false;
    }
    return true;
  });
  assert.ok(ok, 'conversation open with keys on every device');
};

const talk = async (ctx, mesh) => {
  await bootAll(ctx, ['a', 'b', 'x', 'c'], mesh);
  const { a, x } = ctx.devices;
  await a.running.api.request({ peer: ctx.bob.userId });
  const seen = await until(async () => {
    const list = await x.running.api.list();
    return list.some((item) => item.state === 'incoming');
  });
  assert.ok(seen, 'bob sees the request');
  await x.running.api.accept({ peer: ctx.alice.userId });
  await keyed(ctx);
};

const texts = async (device, peer) => {
  const { items } = await device.running.api.query({
    peer,
    entity: 'message',
  });
  return JSON.stringify(
    items
      .map((item) => [item.id, item.value.content, item.value.deleted ?? null])
      .sort(),
  );
};

test('a request is accepted and all devices learn the chat', async () => {
  const ctx = await hubKit.setup();
  await talk(ctx);
  const { a, b, x, c } = ctx.devices;
  const conversation = ctx.lib.ids.conversationIdOf(
    ctx.alice.userId,
    ctx.bob.userId,
  );
  for (const device of [a, b, x, c]) {
    const open = await until(async () => {
      const list = await device.running.api.list();
      return list.length === 1 && list[0].state === 'open';
    });
    assert.ok(open);
    const [item] = await device.running.api.list();
    assert.equal(item.conversation, conversation);
    assert.equal(
      item.peer,
      device.user === ctx.alice ? ctx.bob.userId : ctx.alice.userId,
    );
  }
});

const post = (device, peer, id, content) =>
  device.running.api.post({
    peer,
    id,
    fields: {
      chat: 'c',
      author: device.user.userId,
      content,
      timestamp: 1,
    },
  });

const same = (ctx, tags, peerOf) => async () => {
  const views = [];
  for (const tag of tags) {
    const device = ctx.devices[tag];
    views.push(await texts(device, peerOf(device)));
  }
  return views.every((view) => view === views[0]) && views[0] !== '[]';
};

test('messages from any device converge on all four devices', async () => {
  const ctx = await hubKit.setup();
  await talk(ctx);
  const { a, b, x, c } = ctx.devices;
  const peerOf = (device) =>
    device.user === ctx.alice ? ctx.bob.userId : ctx.alice.userId;
  await post(b, ctx.bob.userId, 'm1', 'from alice phone');
  await post(x, ctx.alice.userId, 'm2', 'from bob laptop');
  await post(c, ctx.alice.userId, 'm3', 'from bob phone');
  await post(a, ctx.bob.userId, 'm4', 'from alice laptop');
  const tags = ['a', 'b', 'x', 'c'];
  const ok = await hubKit.converged(ctx, tags, async (device) => {
    const view = await texts(device, peerOf(device));
    return JSON.parse(view).length === 4;
  });
  assert.ok(ok, 'four messages everywhere');
  assert.ok(await same(ctx, tags, peerOf)());
  const edited = await b.running.api.edit({
    peer: ctx.bob.userId,
    id: 'm1',
    fields: { content: 'edited', edited: 2 },
  });
  assert.equal(edited.state, 'committed');
  await x.running.api.remove({ peer: ctx.alice.userId, id: 'm2', deleted: 3 });
  const done = await hubKit.converged(ctx, tags, async (device) => {
    const view = JSON.parse(await texts(device, peerOf(device)));
    const first = view.find((item) => item[0] === 'm1');
    const second = view.find((item) => item[0] === 'm2');
    return first[1] === 'edited' && second[2] === 3 && second[1] === '';
  });
  assert.ok(done, 'edit and delete converge');
  for (const tag of tags) {
    assert.deepEqual(ctx.devices[tag].reports, []);
  }
});

test('duplicates through several paths are applied once', async () => {
  const ctx = await hubKit.setup();
  await talk(ctx);
  const { a, x } = ctx.devices;
  await post(a, ctx.bob.userId, 'm1', 'once');
  await hubKit.converged(
    ctx,
    ['x'],
    async (device) =>
      JSON.parse(await texts(device, ctx.alice.userId)).length === 1,
  );
  await settle();
  const session = x.running.active().sessions.values().next().value;
  await session.sync?.stop();
  const scope = ctx.hub.scopes.get(session.scope);
  const records = scope.ops.map((item, index) => ({
    text: item.text,
    position: index,
  }));
  assert.ok(records.length > 0);
  const received = new Set(
    records.map(
      ({ text }) => ctx.lib.operations.readOperation(text).header.opId,
    ),
  );
  const applied = () =>
    session.store.applied().filter(({ opId }) => received.has(opId));
  await session.store.receive(records);
  const before = applied();
  assert.ok(before.length > 0);
  const again = await session.store.receive([...records, ...records]);
  assert.ok(again.every((item) => item.duplicate === true));
  assert.deepEqual(applied(), before);
  assert.equal(session.store.stats().rejected, 0);
  assert.equal(JSON.parse(await texts(x, ctx.alice.userId)).length, 1);
});

test('an unrelated user cannot open or read the conversation', async () => {
  const ctx = await hubKit.setup();
  await talk(ctx);
  await ctx.boot('e');
  const { a, e } = ctx.devices;
  await post(a, ctx.bob.userId, 'm1', 'private words');
  assert.equal(
    await codeOf(e.running.api.query({ peer: ctx.alice.userId })),
    'direct/closed',
  );
  assert.equal(
    await codeOf(
      e.running.api.post({ peer: ctx.alice.userId, id: 'x', fields: { a: 1 } }),
    ),
    'direct/closed',
  );
  const scope = ctx.lib.direct.directScopeOf(ctx.alice.userId, ctx.bob.userId);
  const code = await codeOf(e.transport.pull({ scope }));
  assert.equal(code, 'protected/forbidden');
  assert.equal(
    await codeOf(e.transport.push({ scope, ops: [] })),
    'protected/forbidden',
  );
  const chain = await codeOf(e.transport.history({ user: ctx.alice.userId }));
  assert.equal(chain, 'chain/forbidden');
  const envelopes = ctx.hub.scopes.get(scope).envelopes;
  assert.ok(envelopes.length > 0);
  const eve = e.running.active();
  assert.equal(eve.keyring.size(), 0);
  const request = await e.running.api.request({ peer: ctx.alice.userId });
  assert.equal(request.state, 'requested');
  const closed = await codeOf(e.running.api.query({ peer: ctx.alice.userId }));
  assert.equal(closed, 'direct/closed');
});

const reaches = (device, peer, opId, wanted) =>
  until(async () => {
    const found = await device.running.api.delivery({ peer, opIds: [opId] });
    return found[opId] === wanted;
  });

const stateOfOp = async (device, peer, opId) => {
  const found = await device.running.api.delivery({ peer, opIds: [opId] });
  return found[opId];
};

test('offline messages wait locally then relay, deliver, read', async () => {
  const ctx = await hubKit.setup();
  await talk(ctx);
  const { a, b, x, c } = ctx.devices;
  const bob = ctx.bob.userId;
  const alice = ctx.alice.userId;
  a.transport.online = false;
  x.transport.online = false;
  c.transport.online = false;
  const sent = await post(a, bob, 'm1', 'while offline');
  assert.equal(await stateOfOp(a, bob, sent.opId), 'pending');
  const view = await a.running.api.list();
  assert.equal(view[0].outbox.committed + view[0].outbox.queued, 1);
  assert.equal(JSON.parse(await texts(b, bob)).length, 0);
  a.transport.online = true;
  await a.running.reconnected();
  const relayed = await reaches(a, bob, sent.opId, 'relayed');
  assert.ok(relayed, 'relay ack alone is not delivery');
  await settle();
  assert.equal(await stateOfOp(a, bob, sent.opId), 'relayed');
  assert.equal(await stateOfOp(b, bob, sent.opId), 'sent');
  x.transport.online = true;
  await x.running.reconnected();
  const delivered = await reaches(a, bob, sent.opId, 'delivered');
  assert.ok(delivered, 'a device of the peer acknowledged receipt');
  assert.equal(await stateOfOp(b, bob, sent.opId), 'delivered');
  await x.running.api.read({ peer: alice, opIds: [sent.opId] });
  const read = await reaches(a, bob, sent.opId, 'read');
  assert.ok(read);
  const counts = (await a.running.api.list())[0].outbox;
  assert.equal(counts.committed + counts.queued + counts.relayed, 0);
  c.transport.online = true;
  await c.running.reconnected();
  assert.ok(
    await hubKit.converged(ctx, ['a', 'b', 'x', 'c'], async (device) => {
      const peer = device.user === ctx.alice ? bob : alice;
      return JSON.parse(await texts(device, peer)).length === 1;
    }),
  );
});

test('a receipt cannot be forged by the author or others', async () => {
  const ctx = await hubKit.setup();
  await talk(ctx);
  const { a, x } = ctx.devices;
  const bob = ctx.bob.userId;
  const sent = await post(a, bob, 'm1', 'hello');
  await reaches(a, bob, sent.opId, 'delivered');
  const session = a.running.active().sessions.values().next().value;
  const receipt = {
    entity: 'receipt',
    target: `receipt:${sent.opId}`,
    fields: { [`d-${ctx.bob.userId}`]: true },
  };
  const forged = await codeOf(session.store.commit(receipt, 'receipt'));
  assert.equal(forged, 'personal/invalid');
  const plain = await codeOf(session.store.commit(receipt));
  assert.equal(plain, 'personal/invalid');
  const open = await codeOf(a.running.api.mutate({ peer: bob, ...receipt }));
  assert.equal(open, 'direct/reserved');
  void x;
});

test('a third device of the author receives the history', async () => {
  const ctx = await hubKit.setup();
  await talk(ctx);
  const { a, b, x, c } = ctx.devices;
  const bob = ctx.bob.userId;
  const alice = ctx.alice.userId;
  await post(a, bob, 'm1', 'old news');
  await post(x, alice, 'm2', 'older news');
  await hubKit.converged(ctx, ['a', 'b', 'x', 'c'], async (device) => {
    const peer = device.user === ctx.alice ? bob : alice;
    return JSON.parse(await texts(device, peer)).length === 2;
  });
  await ctx.alice.admit('n', hubKit.INTERACTIVE);
  const n = await hubKit.createDirectDevice(ctx.lib, ctx.hub, ctx.alice, 'n');
  ctx.devices.n = n;
  for (const tag of ['a', 'b']) {
    await ctx.devices[tag].running.membershipChanged();
  }
  ctx.hub.announce(ctx.alice.userId);
  await ctx.boot('n');
  const ok = await hubKit.converged(
    ctx,
    ['n'],
    async (device) => JSON.parse(await texts(device, bob)).length === 2,
  );
  assert.ok(ok, 'the new device reads both chains');
  assert.equal(await texts(n, bob), await texts(a, bob));
  const eve = ctx.devices.e;
  void eve;
  void b;
  void c;
});

test('revoking a device of the peer rotates keys and excludes it', async () => {
  const ctx = await hubKit.setup();
  await talk(ctx);
  const { a, b, x, c } = ctx.devices;
  const bob = ctx.bob.userId;
  const alice = ctx.alice.userId;
  await post(a, bob, 'm1', 'before the revocation');
  await hubKit.converged(
    ctx,
    ['c'],
    async (device) => JSON.parse(await texts(device, alice)).length === 1,
  );
  const scope = ctx.lib.direct.directScopeOf(alice, bob);
  const keyOf = (device) =>
    device.running.active().keyring.latest(scope, alice)?.keyId;
  const first = keyOf(a);
  const storeOf = (device) => {
    const [session] = device.running.active().sessions.values();
    return session;
  };
  const offline = storeOf(c);
  await offline.sync.stop();
  const kept = await post(c, alice, 'kept', 'covered by the checkpoint');
  const delayed = await post(c, alice, 'late', 'held from the partition');
  const due = offline.store.outbox.due(100);
  const operation = ({ opId }) => due.find((item) => item.opId === opId);
  const entry = operation(delayed);
  assert.ok(entry);
  const item = { text: entry.text, position: 2 };
  const [seenWhilePartitioned] = await storeOf(b).store.receive([item], 'peer');
  assert.equal(seenWhilePartitioned.status, 'applied');
  assert.ok((await texts(b, bob)).includes('held from the partition'));
  const history = { text: operation(kept).text, position: 1 };
  const [seenBefore] = await storeOf(x).store.receive([history], 'peer');
  assert.equal(seenBefore.status, 'applied');
  const { createDeviceAdmin } =
    await import('../application/static/device-admin.js');
  const admin = createDeviceAdmin({
    identity: x.identity,
    targets: async ({ revoking }) => [storeOf(x).checkpointTarget(revoking)],
  });
  const revoked = await admin.revoke({ deviceId: c.entry.deviceId });
  assert.equal(revoked.checkpoints, 1);
  await x.running.membershipChanged();
  ctx.hub.announce(bob);
  const rotated = await until(
    async () =>
      keyOf(a) !== first && keyOf(b) === keyOf(a) && keyOf(x) === keyOf(a),
  );
  const rotation = [a, b, x].map((device) => ({
    sync: storeOf(device).sync.state(),
    reports: device.reports.map(({ code, message }) => code ?? message),
    key: keyOf(device),
  }));
  assert.ok(rotated, JSON.stringify(rotation));
  assert.equal(keyOf(c), first);
  const rebuilt = await until(async () => {
    const current = await texts(b, bob).catch(() => null);
    return (
      current !== null &&
      !current.includes('held from the partition') &&
      storeOf(b)
        .store.held()
        .some(({ provenance }) => provenance.opId === delayed.opId)
    );
  });
  assert.ok(rebuilt, 'the partitioned replica removes the uncertain operation');
  assert.ok((await texts(b, bob)).includes('before the revocation'));
  await storeOf(a).store.receive([history], 'peer');
  await post(b, bob, 'm2', 'after the revocation');
  const seen = await hubKit.converged(ctx, ['a', 'x'], async (device) => {
    const peer = device.user === ctx.alice ? bob : alice;
    return JSON.parse(await texts(device, peer)).length === 3;
  });
  assert.ok(seen);
  await settle();
  assert.deepEqual(
    JSON.parse(await texts(c, alice)).map(([id]) => id),
    ['kept', 'late', 'm1'],
  );
  assert.notEqual(keyOf(c), keyOf(a));

  const { createDeviceSettings } =
    await import('../application/static/device-settings-service.js');
  const settingsFor = (device) =>
    createDeviceSettings({
      identity: device.identity,
      direct: device.running,
      personal: { active: () => null, state: () => ({ state: 'off' }) },
    }).api;
  for (const device of [a, x]) {
    const [result] = await storeOf(device).store.receive([item], 'peer');
    assert.equal(result.status, 'quarantined');
    assert.ok(
      !(await texts(device, device === a ? bob : alice)).includes('late'),
    );
  }
  const receiver = settingsFor(a);
  const { quarantine } = await receiver.overview();
  const [held] = quarantine.items;
  assert.equal(held.provenance.opId, delayed.opId);
  const args = { scope, id: held.id };
  const inspect = await receiver.heldInspect(args);
  assert.equal(inspect.ok, true);
  assert.equal(inspect.origin.userId, bob);
  await assert.rejects(receiver.heldReapply(args), {
    code: 'recovery/foreign-author',
  });

  const result = await settingsFor(x).heldReapply(args);
  assert.notEqual(result.opId, delayed.opId);
  const resultSeen = await hubKit.converged(ctx, ['a', 'x'], async (device) => {
    const peer = device === a ? bob : alice;
    return (await texts(device, peer)).includes('held from the partition');
  });
  assert.ok(resultSeen, 'a newly signed recovery reaches the conversation');
  const { items } = await a.running.api.query({ peer: bob, target: 'late' });
  assert.equal(items[0].value.author, bob);
  assert.equal(items[0].value.op, result.opId);
});

test('a restart keeps conversations, messages and counters', async () => {
  const ctx = await hubKit.setup();
  await talk(ctx);
  const { a, b } = ctx.devices;
  const bob = ctx.bob.userId;
  await post(a, bob, 'm1', 'before restart');
  await hubKit.converged(
    ctx,
    ['b'],
    async (device) => JSON.parse(await texts(device, bob)).length === 1,
  );
  await b.running.stop();
  b.transport.online = false;
  b.running = b.direct();
  await b.running.start();
  const [item] = await b.running.api.list();
  assert.equal(item.state, 'open');
  assert.equal(item.keys, 2);
  assert.equal(JSON.parse(await texts(b, bob)).length, 1);
  const sent = await post(b, bob, 'm2', 'offline after restart');
  assert.equal(await stateOfOp(b, bob, sent.opId), 'pending');
  await b.running.stop();
  b.running = b.direct();
  await b.running.start();
  assert.equal(await stateOfOp(b, bob, sent.opId), 'pending');
  b.transport.online = true;
  await b.running.reconnected();
  const done = await hubKit.converged(ctx, ['a', 'b', 'x', 'c'], async (d) => {
    const peer = d.user === ctx.alice ? bob : ctx.alice.userId;
    return JSON.parse(await texts(d, peer)).length === 2;
  });
  assert.ok(done);
});

test('a pending request can be declined by the peer', async () => {
  const ctx = await hubKit.setup();
  await bootAll(ctx, ['a', 'x']);
  const { a, x } = ctx.devices;
  await a.running.api.request({ peer: ctx.bob.userId });
  assert.equal(
    await codeOf(a.running.api.request({ peer: ctx.bob.userId })),
    'direct/exists',
  );
  assert.equal(
    await codeOf(a.running.api.request({ peer: ctx.alice.userId })),
    'direct/peer',
  );
  assert.equal(
    await codeOf(a.running.api.accept({ peer: ctx.bob.userId })),
    'direct/state',
  );
  await until(async () => (await x.running.api.list()).length === 1);
  await x.running.api.decline({ peer: ctx.alice.userId });
  assert.deepEqual(await x.running.api.list(), []);
  assert.equal(ctx.hub.conversations.size, 0);
  await a.running.syncConversations();
  assert.deepEqual(await a.running.api.list(), []);
  assert.equal(
    await codeOf(x.running.api.query({ peer: ctx.alice.userId })),
    'direct/closed',
  );
});

const meshOf = (ctx) => {
  const links = new Set();
  const byId = (id) =>
    Object.values(ctx.devices).find((item) => item.entry.deviceId === id);
  const key = (x, y) => [x, y].sort().join('|');
  const sendOf = (device) => async (to, text) => {
    const from = device.entry.deviceId;
    const target = byId(to);
    if (!links.has(key(from, to)) || !target?.running) return false;
    setImmediate(() => target.running.frame(from, text).catch(() => {}));
    return true;
  };
  const link = async (tagX, tagY) => {
    const [dx, dy] = [ctx.devices[tagX], ctx.devices[tagY]];
    links.add(key(dx.entry.deviceId, dy.entry.deviceId));
    for (const device of Object.values(ctx.devices)) {
      if (!device.running) continue;
      const mine = device.entry.deviceId;
      const list = [...links]
        .map((item) => item.split('|'))
        .filter((pair) => pair.includes(mine))
        .map((pair) => pair.find((id) => id !== mine));
      await device.running.devices(list);
    }
  };
  return { sendOf, link };
};

test('devices of both users sync over authenticated mesh links', async () => {
  const ctx = await hubKit.setup();
  const mesh = meshOf(ctx);
  await talk(ctx, mesh);
  const { a, b, x, c } = ctx.devices;
  const bob = ctx.bob.userId;
  const alice = ctx.alice.userId;
  for (const device of [a, b, x, c]) device.transport.online = false;
  await mesh.link('a', 'x');
  await mesh.link('a', 'b');
  await mesh.link('x', 'c');
  const sent = await post(a, bob, 'm1', 'over the mesh');
  assert.ok(await reaches(a, bob, sent.opId, 'delivered'));
  const ok = await hubKit.converged(ctx, ['a', 'b', 'x', 'c'], async (d) => {
    const peer = d.user === ctx.alice ? bob : alice;
    return JSON.parse(await texts(d, peer)).length === 1;
  });
  assert.ok(ok, 'all four devices have it without the server');
  assert.equal(ctx.hub.scopes.size, 1);
  for (const device of [a, b, x, c]) device.transport.online = true;
  await a.running.reconnected();
  await x.running.reconnected();
  await settle();
  assert.equal(JSON.parse(await texts(x, alice)).length, 1);
  const session = x.running.active().sessions.values().next().value;
  assert.equal(session.store.stats().rejected, 0);
});

test('a mesh receipt preserves relay delivery to other devices', async () => {
  const ctx = await hubKit.setup();
  const mesh = meshOf(ctx);
  await talk(ctx, mesh);
  const { a, x, c } = ctx.devices;
  const bob = ctx.bob.userId;
  const alice = ctx.alice.userId;
  a.transport.online = false;
  x.transport.online = false;
  await mesh.link('a', 'x');
  const sent = await post(a, bob, 'm1', 'mesh and then relay');
  assert.ok(await reaches(a, bob, sent.opId, 'delivered'));
  assert.equal(await texts(c, alice), '[]');

  a.transport.online = true;
  await a.running.reconnected();
  const seen = await until(async () => {
    const { items } = await c.running.api.query({ peer: alice, target: 'm1' });
    return items[0].value?.op === sent.opId;
  });
  assert.ok(seen, 'the device without a mesh link receives the relayed op');
});

test('a link to a stranger or a foreign scope serves nothing', async () => {
  const ctx = await hubKit.setup();
  const mesh = meshOf(ctx);
  for (const tag of ['a', 'x', 'e']) {
    await ctx.boot(tag, { sendPeer: mesh.sendOf(ctx.devices[tag]) });
  }
  const { a, x, e } = ctx.devices;
  await a.running.api.request({ peer: ctx.bob.userId });
  await until(async () => (await x.running.api.list()).length === 1);
  await x.running.api.accept({ peer: ctx.alice.userId });
  await until(async () => (await a.running.api.list())[0]?.state === 'open');
  await until(async () => a.running.active().sessions.size === 1);
  await mesh.link('a', 'e');
  await mesh.link('x', 'e');
  const session = a.running.active().sessions.values().next().value;
  assert.deepEqual(session.mesh.state(), []);
  const forged = `{"s":"${session.scope}","t":"pull","n":1,"after":0}`;
  assert.equal(await a.running.frame(e.entry.deviceId, forged), false);
  assert.equal(await a.running.frame(e.entry.deviceId, '{"t":"pull"}'), false);
});
