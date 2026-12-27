({
  name: 'Video test',
  options: {},

  async run(t) {
    const open = node.module.createRequire(`${process.cwd()}/`);
    const { createKit } = open('./test/fixtures/multi-device/chats-kit.js');
    const { patch } = open('./test/fixtures/multi-device/session-client.js');
    const { connectGuest } = open(
      './test/fixtures/multi-device/node-client.js',
    );
    const isRefused = (value) => value instanceof DomainError;
    const kit = await createKit({ domain, network: '10.0.34', isRefused });
    const { ok } = kit;
    const service = domain.video;
    const { storage } = db.globalstorage;

    let sources = 0;
    const createClient = (source = `10.0.35.${++sources}`) => {
      const events = [];
      const listeners = [];
      const on = (name, listener) => listeners.push(listener);
      const emit = (name, data) => events.push({ name, data });
      const close = () => {
        for (const listener of listeners) listener();
      };
      return { events, on, emit, close, source };
    };
    const peerOf = (n) =>
      `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const offer = (from, to) => ({
      protocol: 'metacom:rtc',
      version: 1,
      source: from,
      target: to,
      generation: peerOf(99),
      description: { type: 'offer', sdp: 'v=0' },
    });
    const emptied = (client, room) =>
      client.events.some(
        ({ name, data }) =>
          name === 'video/peers' &&
          data.room === room &&
          data.peers.length === 0,
      );

    const store = (bytes) => kit.store(storage, bytes);
    const fileOf = async () => {
      const bytes = node.crypto.randomBytes(64);
      const digest = node.crypto.hash('sha256', bytes);
      return { digest, binary: await store(bytes) };
    };
    const tokenOf = () => node.crypto.randomBytes(32).toString('base64url');
    const hashOf = (token) =>
      node.crypto.hash('sha256', Buffer.from(token, 'base64url'), 'base64url');

    let count = 0;
    const linked = async () => {
      const user = await kit.user(`video-${++count}`);
      const client = await kit.login(user, 'a');
      const scope = `personal:${user.userId}`;
      const file = await fileOf();
      const made = await kit.personalEntry(user, 'a', {
        type: 'set',
        clear: 'v:1',
        prev: 0,
        blobs: [file.digest],
      });
      await domain.blobs.stage(scope, made.opId, file.binary, user.userId);
      const ops = [made.text];
      ok(await domain.chats.append(client, { chat: scope, ops }));
      const token = tokenOf();
      const args = { digest: file.digest, operation: made.opId };
      ok(await domain.links.link(client, { ...args, hash: hashOf(token) }));
      return { user, client, room: file.digest, token };
    };

    await t.test('A link lets guests into the room of its file', async () => {
      const { client, room, token } = await linked();
      const ada = createClient();
      const bob = createClient();
      const mallory = createClient();
      const [ADA, BOB] = [peerOf(1), peerOf(2)];
      const joined = await service.announce(ada, { room, peer: ADA, token });
      node.assert.deepStrictEqual(Array.from(joined.peers), [ADA]);
      ok(await service.announce(bob, { room, peer: BOB, token }));
      const stray = { room, peer: peerOf(3) };
      node.assert.strictEqual(await service.announce(mallory, stray), null);
      const other = { ...stray, token: tokenOf() };
      node.assert.strictEqual(await service.announce(mallory, other), null);
      const foreign = { ...stray, room: 'a'.repeat(64), token };
      node.assert.strictEqual(await service.announce(mallory, foreign), null);
      const taken = { room, peer: ADA, token };
      node.assert.strictEqual(await service.announce(mallory, taken), null);
      const hijack = { room, from: ADA, to: BOB, message: offer(ADA, BOB) };
      node.assert.strictEqual(service.signal(mallory, hijack), false);
      node.assert.strictEqual(
        service.leave(mallory, { room, peer: ADA }),
        false,
      );
      node.assert.strictEqual(service.signal(ada, hijack), true);
      const relayed = bob.events.filter((e) => e.name === 'video/signal');
      node.assert.strictEqual(relayed.length, 1);
      const { description, ...envelope } = offer(ADA, BOB);
      const passes = (fields) => {
        const message = { ...envelope, ...fields };
        return service.signal(ada, { ...hijack, message });
      };
      const line = { candidate: 'candidate:1' };
      node.assert.strictEqual(passes({ candidate: line }), true);
      const { message } = bob.events.at(-1).data;
      node.assert.strictEqual(message.candidate.candidate, line.candidate);
      const wide = { ...description, sdp: '\u0439'.repeat(32_769) };
      const far = { ...line, sdpMid: '0', sdpMLineIndex: 65_536 };
      const media = { 0: 'camera' };
      node.assert.strictEqual(passes({ description: wide }), false);
      node.assert.strictEqual(passes({ candidate: far }), false);
      node.assert.strictEqual(passes({ description, media }), false);
      const forged = { ...hijack, message: offer(BOB, ADA) };
      node.assert.strictEqual(service.signal(ada, forged), false);
      const text = JSON.stringify([...ada.events, ...bob.events]);
      node.assert.strictEqual(text.includes(token), false);
      ok(await domain.links.unlink(client, { hash: hashOf(token) }));
      node.assert.ok(emptied(ada, room) && emptied(bob, room));
      node.assert.strictEqual(service.rooms.has(room), false);
      const again = { room, peer: ADA, token };
      node.assert.strictEqual(await service.announce(ada, again), null);
      for (const one of [ada, bob, mallory]) one.close();
    });

    await t.test('TURN names a device, or the address of guests', async () => {
      const restore = patch(config.metaice, { secret: 'turn-secret' });
      try {
        const { user, client, room, token } = await linked();
        const host = 'chat.example.com';
        const nameOf = async (viewer, peer) => {
          const args = { room, peer, token, host };
          const { iceServers } = ok(await service.announce(viewer, args));
          return iceServers[1].username.split(':')[1];
        };
        const { deviceId } = user.devices.a;
        const [ada, bob] = [1, 2].map(() => createClient('10.0.37.1'));
        const far = createClient('10.0.37.2');
        const [left, right] = [1, 2].map((n) => createClient(`2001:db8::${n}`));
        const guests = [ada, bob, far, left, right];
        const names = [];
        for (const [i, guest] of guests.entries()) {
          names.push(await nameOf(guest, peerOf(110 + i)));
        }
        const [first, second, other, ...network] = names;
        node.assert.match(first, /^guest-[\w-]{43}$/);
        node.assert.strictEqual(second, first);
        node.assert.notStrictEqual(other, first);
        node.assert.strictEqual(network[0], network[1]);
        node.assert.strictEqual(new Set(names).size, 3);
        for (const guest of guests) guest.close();
        const again = createClient('10.0.37.1');
        node.assert.strictEqual(await nameOf(again, peerOf(120)), first);
        node.assert.strictEqual(await nameOf(client, peerOf(12)), deviceId);
        node.assert.strictEqual(await nameOf(client, peerOf(13)), deviceId);
        const late = await kit.login(user, 'a');
        const { recordOf } = domain.accounts;
        const heal = patch(domain.accounts, {
          async recordOf(userId) {
            const record = await recordOf(userId);
            const devices = record.devices.map((device) => ({
              ...device,
              removed: 1,
            }));
            return { ...record, devices };
          },
        });
        const args = { room, peer: peerOf(14), token, host };
        const refused = await service.announce(late, args).finally(heal);
        node.assert.strictEqual(refused, null);
        node.assert.strictEqual(service.rooms.get(room).has(args.peer), false);
        again.close();
      } finally {
        restore();
      }
    });

    const revocations = (name, run) =>
      t.test(name, async () => {
        const calls = [];
        const restore = patch(config.metaice, { secret: 'turn-secret' });
        const recover = patch(application, {
          callProviders: async ({ args }) => {
            calls.push(Array.from(args, ({ peer }) => peer).sort());
          },
        });
        const until = async (length) => {
          for (let i = 0; i < 500 && calls.length < length; i++) {
            await metarhia.metautil.delay(10);
          }
          node.assert.strictEqual(calls.length, length);
        };
        try {
          await run({ calls, until, revoked: domain.ice.revoked });
        } finally {
          domain.ice.end();
          for (const peer of domain.ice.revoked.keys()) {
            const { products } = db.globalstorage;
            await products.drop('turn-revocation', 'local:ice', peer);
          }
          domain.ice.revoked.clear();
          recover();
          restore();
        }
      });
    const join = async (viewer, { room, token }, n) => {
      const args = { room, peer: peerOf(n), token, host: 'chat.example' };
      const { iceServers } = ok(await service.announce(viewer, args));
      const [expiry, name] = iceServers[1].username.split(':');
      const second = Number(expiry) - config.metaice.credentialTtl;
      return { second, name };
    };
    const secondOf = (time) => Math.floor(time / 1000);

    await revocations(
      'TURN of an address ends with its last guest',
      async ({ calls, until, revoked }) => {
        const guestOf = (source) => domain.ice.guestOf({ source });
        const one = await linked();
        const two = await linked();
        const three = await linked();
        const shared = '10.0.38.1';
        const alone = '10.0.38.2';
        const [ada, bob, eve] = [1, 2, 3].map(() => createClient(shared));
        const carol = createClient(alone);
        const early = createClient('10.0.38.3');
        await join(ada, one, 15);
        await join(carol, one, 16);
        await join(one.client, one, 17);
        await join(early, one, 18);
        service.leave(early, { room: one.room, peer: peerOf(18) });
        await join(bob, two, 19);
        node.assert.deepStrictEqual(Array.from(service.names), [
          [guestOf(shared), 2],
          [guestOf(alone), 1],
        ]);
        const hash = hashOf(one.token);
        ok(await domain.links.unlink(one.client, { hash }));
        await until(1);
        node.assert.deepStrictEqual(calls[0], [guestOf(alone)]);
        const { deviceId } = one.user.devices.a;
        node.assert.strictEqual(revoked.has(deviceId), false);
        const name = guestOf(shared);
        service.unlinked(hashOf(two.token));
        const next = await join(eve, three, 20);
        await until(2);
        node.assert.deepStrictEqual(calls[1], [guestOf(alone), name].sort());
        node.assert.strictEqual(next.name, name);
        node.assert.ok(next.second > secondOf(revoked.get(name)));
        node.assert.strictEqual(service.names.get(name), 1);
        for (const viewer of [ada, bob, eve, carol, early]) viewer.close();
        node.assert.strictEqual(service.names.has(name), false);
      },
    );

    await revocations(
      'A renewal that finds the right ended ends the name too',
      async ({ calls, until, revoked }) => {
        const file = await linked();
        const { room, token } = file;
        const [ada, bob] = [1, 2].map(() => createClient('10.0.38.4'));
        const { name } = await join(ada, file, 21);
        await join(bob, file, 22);
        const renew = (viewer, n) =>
          service.announce(viewer, { room, peer: peerOf(n), token });
        const heal = patch(domain.links, { found: async () => null });
        try {
          node.assert.strictEqual(await renew(ada, 21), null);
          node.assert.ok(emptied(ada, room));
          node.assert.strictEqual(revoked.has(name), false);
          node.assert.strictEqual(await renew(bob, 22), null);
          node.assert.strictEqual(revoked.has(name), true);
        } finally {
          heal();
        }
        await until(1);
        node.assert.deepStrictEqual(calls, [[name]]);
        for (const viewer of [ada, bob]) viewer.close();
      },
    );

    await revocations(
      'A guest that stopped renewing does not hold the name',
      async ({ calls, until, revoked }) => {
        const one = await linked();
        const two = await linked();
        const [ada, bob] = [1, 2].map(() => createClient('10.0.38.5'));
        const { name } = await join(ada, one, 23);
        await join(bob, two, 24);
        const silent = service.rooms.get(two.room).get(peerOf(24));
        silent.last -= 46000;
        service.swept = 0;
        service.unlinked(hashOf(one.token));
        node.assert.strictEqual(revoked.has(name), true);
        node.assert.strictEqual(service.rooms.has(two.room), false);
        const next = await join(bob, two, 24);
        node.assert.ok(next.second > secondOf(revoked.get(name)));
        await until(1);
        node.assert.deepStrictEqual(calls, [[name]]);
        for (const viewer of [ada, bob]) viewer.close();
      },
    );

    await t.test(
      'A popular file opens as many groups as it needs',
      async () => {
        const { room, token } = await linked();
        const viewers = [];
        const join = async (n) => {
          const client = createClient();
          const peer = peerOf(100 + n);
          const joined = await service.announce(client, { room, peer, token });
          viewers.push({ client, peer, joined });
          return joined;
        };
        for (let n = 0; n < 30; n++) {
          node.assert.notStrictEqual(await join(n), null);
        }
        const sizes = () =>
          Array.from(service.groups.get(room), (group) => group.size);
        node.assert.deepStrictEqual(sizes(), [12, 12, 6]);
        const [first, second] = viewers;
        const stranger = viewers[12];
        const across = {
          room,
          from: first.peer,
          to: stranger.peer,
          message: offer(first.peer, stranger.peer),
        };
        node.assert.strictEqual(service.signal(first.client, across), false);
        const inside = {
          ...across,
          to: second.peer,
          message: offer(first.peer, second.peer),
        };
        node.assert.strictEqual(service.signal(first.client, inside), true);
        const heard = stranger.client.events.filter(
          ({ name }) => name === 'video/peers',
        );
        const seen = new Set(heard.flatMap(({ data }) => data.peers));
        node.assert.strictEqual(seen.has(first.peer), false);
        node.assert.ok(service.leave(first.client, { room, peer: first.peer }));
        const next = await join(30);
        node.assert.strictEqual(next.peers.length, 12);
        node.assert.deepStrictEqual(sizes(), [12, 12, 6]);
        const restore = patch(service, { count: 1 << 20 });
        try {
          for (let n = 31; n < 37; n++) await join(n);
          node.assert.deepStrictEqual(sizes(), [12, 12, 12]);
          node.assert.strictEqual(await join(37), null);
        } finally {
          restore();
        }
        for (const { client } of viewers) client.close();
        node.assert.strictEqual(service.rooms.has(room), false);
        node.assert.strictEqual(service.groups.has(room), false);
      },
    );

    await t.test(
      'A thousand viewers of one file all find a place',
      async () => {
        const { room, token } = await linked();
        const before = service.count;
        const clients = [];
        for (let n = 0; n < 1000; n++) {
          const client = createClient();
          clients.push(client);
          const peer = peerOf(10000 + n);
          const joined = await service.announce(client, { room, peer, token });
          node.assert.notStrictEqual(joined, null);
        }
        node.assert.strictEqual(service.groups.get(room).size, 84);
        node.assert.strictEqual(service.count - before, 84);
        for (const client of clients) client.close();
        node.assert.strictEqual(service.count, before);
      },
    );

    await t.test('Guests from one address fill two places', async () => {
      const { room, token } = await linked();
      const source = '10.0.36.1';
      const guests = [1, 2, 3].map(() => createClient(source));
      const results = [];
      for (const [i, guest] of guests.entries()) {
        const args = { room, peer: peerOf(10 + i), token };
        results.push(await service.announce(guest, args));
      }
      node.assert.deepStrictEqual(
        results.map((result) => result !== null),
        [true, true, false],
      );
      for (const guest of guests) guest.close();
      node.assert.strictEqual(service.rooms.has(room), false);
    });

    await t.test('Guests of one IPv6 network fill two places', async () => {
      const { room, token } = await linked();
      const network = [1, 2, 3].map((n) => `2001:db8:36:1::${n}`);
      const guests = network.concat('2001:db8:36:2::1').map(createClient);
      const results = [];
      for (const [i, guest] of guests.entries()) {
        const args = { room, peer: peerOf(20 + i), token };
        results.push(await service.announce(guest, args));
      }
      node.assert.deepStrictEqual(
        results.map((result) => result !== null),
        [true, true, false, true],
      );
      guests[0].close();
      const args = { room, peer: peerOf(22), token };
      ok(await service.announce(guests[2], args));
      for (const guest of guests) guest.close();
      node.assert.strictEqual(service.rooms.has(room), false);
    });

    await t.test(
      'Readers of an open chat join while it holds the file',
      async () => {
        const alice = await kit.user('video-alice');
        const bob = await kit.user('video-bob');
        const writer = await kit.login(alice, 'a');
        const reader = await kit.login(bob, 'a');
        const opened = await kit.found(alice, 'a', { mode: 'open' });
        const general = opened.scope;
        ok(
          await domain.chats.append(writer, {
            chat: general,
            ops: [opened.text],
          }),
        );
        const file = await fileOf();
        const operation = kit.randomId();
        await domain.blobs.stage(general, operation, file.binary, alice.userId);
        const size = 64;
        const mime = 'video/mp4';
        const item = {
          blob: file.digest,
          key: '',
          details: '',
          name: 'v.mp4',
          mime,
          size,
        };
        const body = { ...kit.message('video'), files: [item] };
        const fields = { scope: general, type: 'message', opId: operation };
        const blobs = [file.digest];
        const text = await kit.write(alice, 'a', { ...fields, blobs, body });
        const done = ok(
          await domain.chats.append(writer, { chat: general, ops: [text] }),
        );
        node.assert.strictEqual(done.results[0].status, 'stored');
        const room = file.digest;
        const args = { room, peer: peerOf(20), chat: general, operation };
        const joins = async (client, given) => {
          const joined = await service.announce(client, given);
          return joined !== null;
        };
        node.assert.strictEqual(await joins(reader, args), true);
        const wrong = { ...args, peer: peerOf(21), operation: kit.randomId() };
        node.assert.strictEqual(await joins(writer, wrong), false);
        const closed = `chat:ordinary:${kit.randomId()}`;
        const group = { ...args, peer: peerOf(22), chat: closed };
        node.assert.strictEqual(await joins(writer, group), false);
        const guest = createClient();
        const anonymous = { ...args, peer: peerOf(23) };
        node.assert.strictEqual(await joins(guest, anonymous), false);
        const own = { ...args, peer: peerOf(24) };
        node.assert.strictEqual(await joins(writer, own), true);
        service.ended(general, operation);
        node.assert.ok(emptied(writer, room) && emptied(reader, room));
        node.assert.strictEqual(service.rooms.has(room), false);
        node.assert.strictEqual(await joins(reader, args), true);
        await domain.blobs.serial(general, () =>
          domain.blobs.dropPage(general, operation),
        );
        node.assert.strictEqual(await joins(reader, args), false);
        node.assert.strictEqual(service.rooms.has(room), false);
        guest.close();
      },
    );

    const { host, port } = application.server;
    const origin = `http://${host || '127.0.0.1'}:${port}`;

    await t.test(
      'A page without an account joins on a public node',
      async () => {
        const { room, token } = await linked();
        const args = { room, peer: peerOf(30), token };
        const restore = patch(config.admission, { access: 'public' });
        const guest = await connectGuest(origin);
        try {
          await guest.load('video');
          const joined = await guest.api.video.announce(args);
          node.assert.deepStrictEqual(Array.from(joined.peers), [args.peer]);
          node.assert.ok(Array.isArray(joined.iceServers));
          const left = await guest.api.video.leave({ room, peer: args.peer });
          node.assert.strictEqual(left, true);
        } finally {
          guest.close();
          restore();
        }
        const closed = await connectGuest(origin);
        try {
          await closed.load('video');
          const refused = await closed.api.video.announce(args).then(
            () => null,
            (error) => error,
          );
          node.assert.strictEqual(refused?.code, 'auth/required');
        } finally {
          closed.close();
        }
      },
    );
  },
});
