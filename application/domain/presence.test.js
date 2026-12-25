({
  name: 'Presence test',
  options: {},

  async run(t) {
    const root = process.cwd();
    const open = (file) => {
      const path = node.path.join(root, file);
      return node.module.createRequire(path)(path);
    };
    const { createKit } = open('test/fixtures/multi-device/chats-kit.js');
    const isRefused = (value) => value instanceof DomainError;
    const kit = await createKit({ domain, network: '10.0.33', isRefused });
    const presence = domain.presence;
    const { products } = db.globalstorage;
    const LOCAL = { sync: 'local' };

    const ok = (value) => {
      node.assert.ok(!isRefused(value), `${value?.code}`);
      return value;
    };
    const isCode = (value, code) => {
      node.assert.ok(isRefused(value), `${code} expected`);
      node.assert.strictEqual(value.code, code);
    };

    const GENERATION = '00000000-0000-4000-8000-00000000000a';
    const rtc = (source, target) => ({
      protocol: 'metacom:rtc',
      version: 1,
      source,
      target,
      generation: GENERATION,
      description: { type: 'offer', sdp: 'v=0' },
    });
    const knock = { protocol: 'xxii:mesh', kind: 'knock' };
    const refuse = { protocol: 'xxii:mesh', kind: 'refuse', code: 'c' };

    let count = 0;
    const online = async (user, label) => {
      const client = await kit.login(user, label);
      const peer = user.devices[label].deviceId;
      node.assert.strictEqual(
        presence.announce(client, { peer, nick: label }),
        true,
      );
      return { client, peer };
    };
    const people = async () => {
      const tag = `presence-${++count}`;
      const alice = await kit.user(`${tag}-alice`);
      await kit.add(alice, 'b');
      await kit.add(alice, 's', 'storage');
      const bob = await kit.user(`${tag}-bob`);
      const eve = await kit.user(`${tag}-eve`);
      return { alice, bob, eve };
    };
    const peersOf = (page) => page.devices.map((item) => item.peer).sort();
    const heard = (client, name) =>
      client.events.filter((item) => item.name === name);
    const join = async (scope, users) => {
      const founding = { mode: 'ordinary', writers: 'all' };
      const group = { about: null, roster: 1, founding };
      await products.set('chat-group', scope, scope, group, LOCAL);
      for (const user of users) {
        const { userId } = user;
        const account = `${userId} ${scope}`;
        const data = { userId, role: 'member', at: 0, since: 0, account };
        await products.set('chat-member', scope, userId, data, LOCAL);
      }
    };
    const groupOf = () => `chat:ordinary:${kit.randomId()}`;

    await t.test('The own account lists its online devices', async () => {
      const { alice, bob } = await people();
      const a = await online(alice, 'a');
      const b = await online(alice, 'b');
      const other = await online(bob, 'a');
      const scope = `account:${alice.userId}`;
      const own = ok(await presence.list(a.client, { scope }));
      node.assert.deepStrictEqual(peersOf(own), [a.peer, b.peer].sort());
      node.assert.strictEqual(own.next, null);
      node.assert.deepStrictEqual(Object.keys(own.devices[0]).sort(), [
        'nick',
        'peer',
        'status',
        'userId',
      ]);
      isCode(await presence.list(other.client, { scope }), 'presence/scope');
      isCode(await presence.list(a.client, {}), 'presence/invalid');
      const wide = { scope, limit: 257 };
      isCode(await presence.list(a.client, wide), 'presence/invalid');
    });

    await t.test(
      'A direct chat lists both accounts once accepted',
      async () => {
        const { alice, bob, eve } = await people();
        const a = await online(alice, 'a');
        const x = await online(bob, 'a');
        const e = await online(eve, 'a');
        const id = kit.lib.ids.conversationIdOf(alice.userId, bob.userId);
        const scope = `direct:${id}`;
        isCode(await presence.list(a.client, { scope }), 'presence/scope');
        await kit.direct(alice, bob);
        const both = ok(await presence.list(a.client, { scope }));
        node.assert.deepStrictEqual(peersOf(both), [a.peer, x.peer].sort());
        isCode(await presence.list(e.client, { scope }), 'presence/scope');
      },
    );

    await t.test('A group lists the devices of members in pages', async () => {
      const { alice, bob, eve } = await people();
      const a = await online(alice, 'a');
      await online(alice, 'b');
      const x = await online(bob, 'a');
      const e = await online(eve, 'a');
      const scope = groupOf();
      isCode(await presence.list(a.client, { scope }), 'presence/scope');
      await join(scope, [alice, bob, eve]);
      const all = ok(await presence.list(x.client, { scope }));
      node.assert.strictEqual(all.devices.length, 4);
      const first = ok(await presence.list(x.client, { scope, limit: 1 }));
      const seen = [...peersOf(first)];
      let next = first.next;
      while (next !== null) {
        const args = { scope, limit: 1, after: next };
        const page = ok(await presence.list(x.client, args));
        seen.push(...peersOf(page));
        next = page.next;
      }
      node.assert.deepStrictEqual(seen.sort(), peersOf(all));
      await domain.chats.drop('chat-member', scope, eve.userId);
      isCode(await presence.list(e.client, { scope }), 'presence/scope');
    });

    await t.test('Storage devices do not appear', async () => {
      const { alice } = await people();
      const s = await kit.login(alice, 's');
      const peer = alice.devices.s.deviceId;
      node.assert.strictEqual(presence.announce(s, { peer, nick: 's' }), false);
      const a = await online(alice, 'a');
      const scope = `account:${alice.userId}`;
      const own = ok(await presence.list(a.client, { scope }));
      node.assert.deepStrictEqual(peersOf(own), [a.peer]);
      const other = alice.devices.b.deviceId;
      const spoof = { peer: other, nick: 'x' };
      node.assert.strictEqual(presence.announce(a.client, spoof), false);
    });

    await t.test('Changes reach the devices that listed a scope', async () => {
      // Only this test sends the notices, however long its steps take
      clearTimeout(presence.timer);
      presence.timer = 0;
      const { alice, bob, eve } = await people();
      const a = await online(alice, 'a');
      const x = await online(bob, 'a');
      const e = await online(eve, 'a');
      const scope = groupOf();
      await join(scope, [alice, bob]);
      ok(await presence.list(a.client, { scope }));
      ok(await presence.list(x.client, { scope }));
      const own = `account:${alice.userId}`;
      ok(await presence.list(a.client, { scope: own }));
      const before = (client) => heard(client, 'presence/changed').length;
      const counts = [a, x, e].map(({ client }) => before(client));
      const b = await online(alice, 'b');
      await presence.flush();
      const changed = (client, at) => {
        const items = heard(client, 'presence/changed').slice(at);
        return Array.from(items, (item) => item.data.scope).sort();
      };
      node.assert.deepStrictEqual(changed(a.client, counts[0]), [own, scope]);
      node.assert.deepStrictEqual(changed(x.client, counts[1]), [scope]);
      node.assert.deepStrictEqual(changed(e.client, counts[2]), []);
      await domain.chats.drop('chat-member', scope, bob.userId);
      const later = before(x.client);
      b.client.close();
      await presence.flush();
      node.assert.strictEqual(before(x.client), later);
      const watched = presence.watchers.get(scope)?.has(x.client) ?? false;
      node.assert.strictEqual(watched, false);
      const gone = ok(await presence.list(a.client, { scope: own }));
      node.assert.deepStrictEqual(peersOf(gone), [a.peer]);
      presence.timer = null;
    });

    await t.test(
      'Signals need a shared scope and an online target',
      async () => {
        const { alice, bob, eve } = await people();
        const a = await online(alice, 'a');
        const b = await online(alice, 'b');
        const x = await online(bob, 'a');
        const e = await online(eve, 'a');
        await kit.direct(alice, bob);
        const id = kit.lib.ids.conversationIdOf(alice.userId, bob.userId);
        const direct = `direct:${id}`;
        const send = (from, to, scope, data) =>
          presence.signal(from.client, { scope, to: to.peer, data });
        ok(await send(a, x, direct, rtc(a.peer, x.peer)));
        const got = heard(x.client, 'signal/message').at(-1).data;
        node.assert.strictEqual(got.scope, direct);
        node.assert.strictEqual(got.from, a.peer);
        node.assert.strictEqual(got.userId, alice.userId);
        node.assert.strictEqual(got.data.target, x.peer);
        const lastOf = (person) => {
          const { data } = heard(person.client, 'signal/message').at(-1);
          return { ...data.data };
        };
        ok(await send(x, a, direct, { ...knock, code: 'c' }));
        node.assert.deepStrictEqual(lastOf(a), knock);
        ok(await send(a, x, direct, refuse));
        node.assert.deepStrictEqual(lastOf(x), refuse);
        const bare = { protocol: 'xxii:mesh', kind: 'refuse' };
        isCode(await send(a, x, direct, bare), 'signal/invalid');
        const own = `account:${alice.userId}`;
        ok(await send(a, b, own, knock));
        isCode(await send(a, x, own, knock), 'signal/offline');
        isCode(await send(a, e, direct, knock), 'signal/offline');
        isCode(await send(e, a, own, knock), 'signal/scope');
        isCode(await send(e, b, direct, knock), 'signal/scope');
        const away = { peer: 'f'.repeat(64) };
        isCode(await send(e, away, own, knock), 'signal/scope');
        isCode(await send(a, x, direct, rtc(x.peer, a.peer)), 'signal/invalid');
        const loud = { ...refuse, code: 'x'.repeat(33) };
        isCode(await send(a, x, direct, loud), 'signal/invalid');
        const silent = { peer: alice.devices.s.deviceId };
        isCode(await send(a, silent, own, knock), 'signal/offline');
        node.assert.strictEqual(heard(e.client, 'signal/message').length, 0);
        for (let i = 0; i < 256; i++) await send(a, b, own, knock);
        isCode(await send(a, b, own, knock), 'signal/rate');
      },
    );

    await t.test('A guest knocks without joining presence', async () => {
      const { guestPair } = open('test/fixtures/two-nodes.js');
      const pair = await guestPair(domain, '10.0.71');
      const { client, chat: scope, deviceId, locals, peer } = pair;
      const [one, two, third] = locals;
      const send = (sender, to, data) =>
        presence.signal(sender, { scope, to, data });
      const refused = async (to, data) =>
        isCode(await send(client, to, data), 'guest/unavailable');
      try {
        const start = () => send(client, peer, knock);
        await refused(one.peer, rtc(deviceId, one.peer));
        await refused(one.peer, knock);
        isCode(
          await presence.signal(client, {
            scope: `account:${peer}`,
            to: peer,
            data: knock,
          }),
          'guest/unavailable',
        );
        ok(await start());
        const received = ({ client }) => heard(client, 'signal/message').length;
        node.assert.deepStrictEqual(Array.from(locals, received), [1, 1, 0]);
        const page = ok(await presence.list(one.client, { scope }));
        node.assert.ok(!peersOf(page).includes(deviceId));
        node.assert.strictEqual(presence.peerOf(client), '');
        isCode(await send(third.client, deviceId, knock), 'signal/offline');
        const other = pair.connect();
        const outbound = rtc(deviceId, one.peer);
        const inbound = rtc(one.peer, deviceId);
        const high = deviceId > one.peer;
        const offer = high ? outbound : inbound;
        const answer = high ? inbound : outbound;
        answer.description.type = 'answer';
        const local = () => send(one.client, deviceId, inbound);
        const guest = () => send(client, one.peer, outbound);
        isCode(await send(other, one.peer, outbound), 'guest/unavailable');
        if (!high) await refused(one.peer, outbound);
        if (high) ok(await send(one.client, deviceId, knock));
        ok(await (high ? guest() : local()));
        ok(await (high ? local() : guest()));
        node.assert.strictEqual(offer.description.type, 'offer');
        const wrong = { ...outbound, generation: node.crypto.randomUUID() };
        await refused(one.peer, wrong);
        const candidate = {
          ...outbound,
          description: undefined,
          candidate: { candidate: 'line' },
        };
        ok(await send(client, one.peer, candidate));
        const replacement = await pair.kit.login(pair.bob, 'a');
        presence.announce(replacement, { peer: one.peer, nick: 'again' });
        await refused(one.peer, candidate);
        isCode(await send(replacement, deviceId, knock), 'signal/offline');
        for (const device of [two.client, third.client, replacement]) {
          presence.leave(device);
        }
        isCode(await start(), 'signal/offline');
        presence.announce(two.client, { peer: two.peer, nick: 'back' });
        ok(await start());
        pair.entry.blocked = true;
        await refused(two.peer, refuse);
        isCode(await send(two.client, deviceId, knock), 'signal/offline');
      } finally {
        pair.close();
      }
    });

    for (const client of kit.clients) client.close();
  },
});
