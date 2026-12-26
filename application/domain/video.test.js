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
