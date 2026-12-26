({
  name: 'Call test',
  options: {},

  async run(t) {
    const ADA = '00000000-0000-4000-8000-00000000000a';
    const BOB = '00000000-0000-4000-8000-00000000000b';
    const open = node.module.createRequire(`${process.cwd()}/`);
    const session = open('./test/fixtures/multi-device/session-client.js');

    const createClient = () => {
      const events = [];
      const listeners = [];
      const on = (name, listener) => listeners.push(listener);
      const emit = (name, data) => events.push({ name, data });
      const close = () => {
        for (const listener of listeners) listener();
      };
      return { events, on, emit, close, ...session.SESSION };
    };

    const { guestPair } = open('./test/fixtures/two-nodes.js');
    const { createFakes } = open(
      './test/fixtures/multi-device/fake-accounts.js',
    );
    const fakes = createFakes(domain);
    const { admit } = fakes;

    const person = (clients, peer) => {
      admit(peer, peer);
      const client = createClient();
      clients.push(client);
      const auth = domain.auth.stateOf(client);
      domain.auth.attach(client, auth, {
        userId: peer,
        deviceId: peer,
        kind: 'full',
      });
      domain.presence.announce(client, { peer, nick: peer });
      return client;
    };

    const done = async (clients) => {
      for (const client of clients) {
        await domain.call.drop(client);
        client.close();
      }
      node.assert.strictEqual(domain.call.calls.size, 0);
      node.assert.strictEqual(domain.call.endpoints.size, 0);
    };

    const isCode = (error, code) => {
      node.assert.ok(error instanceof DomainError);
      node.assert.strictEqual(error.code, code);
      return error;
    };

    const named = (client, name) =>
      client.events.filter((event) => event.name === name);

    const last = (client, name) => {
      const found = named(client, name);
      return found[found.length - 1];
    };

    const patch = (values) => session.patch(config.call, values);

    // Open chats by name, founded as records; an owner is a member record
    const LOCAL = { sync: 'local' };
    const rooms = new Map();
    const seed = async (name, mode = 'open', writers = 'all') => {
      const digest = node.crypto.hash('sha256', name, 'buffer');
      const id = digest.subarray(0, 16).toString('base64url');
      const scope = `chat:${mode}:${id}`;
      const group = { about: null, roster: 1, founding: { mode, writers } };
      const { products } = db.globalstorage;
      await products.set('chat-group', scope, scope, group, LOCAL);
      rooms.set(name, scope);
      return scope;
    };
    const ownedBy = async (owner, name) => {
      const scope = rooms.get(name);
      const account = `${owner} ${scope}`;
      const data = { userId: owner, role: 'owner', at: 1, since: 1, account };
      await db.globalstorage.products.set(
        'chat-member',
        scope,
        owner,
        data,
        LOCAL,
      );
      return () => db.globalstorage.products.drop('chat-member', scope, owner);
    };

    const wait = metarhia.metautil.delay;

    const begin = (client, chat, endpoint, extra = {}) =>
      domain.call.open(client, {
        chat: rooms.get(chat) ?? chat,
        endpoint,
        nick: extra.nick ?? 'nick',
        title: extra.title,
        policy: extra.policy,
      });

    const enter = (client, call, endpoint, extra = {}) =>
      domain.call.join(client, {
        call,
        endpoint,
        nick: extra.nick ?? 'nick',
        token: extra.token,
        resume: extra.resume,
        chat: rooms.get(extra.chat) ?? extra.chat,
        host: extra.host,
        started: extra.started,
        handoff: extra.handoff,
      });

    const crash = () => {
      for (const state of domain.call.calls.values()) {
        if (state.ringing) clearTimeout(state.ringing.timer);
      }
      domain.call.calls.clear();
      domain.call.endpoints.clear();
    };

    const row = (state, endpoint) =>
      state.participants.find((item) => item.endpoint === endpoint);

    // Calls of direct chats and their resume need real accounts with
    // signed entries and conversations
    const { createKit } = open('./test/fixtures/multi-device/chats-kit.js');
    const isRefused = (value) => value instanceof DomainError;
    const kit = await createKit({ domain, network: '10.0.12', isRefused });
    const point = (user, label, n = 1) =>
      `${user.devices[label].deviceId}:${n}`;
    const pairOf = (left, right) =>
      `direct:${kit.lib.ids.conversationIdOf(left.userId, right.userId)}`;

    // Calls of open chats: every account the node serves writes in them
    const ROOMS = ['room', 'one', 'two', 'room-open', 'room-link', 'general'];
    ROOMS.push('room-approval', 'room-lock', 'room-own', 'policy', 'lobby');
    ROOMS.push('full', 'media', 'rates', 'wire', 'live', 'close', 'other');
    ROOMS.push('studio', 'studio-join', 'studio-lobby', 'hands', 'roles');
    for (const room of ROOMS) await seed(room);
    await seed('news', 'open', 'leaders');
    await seed('v-closing', 'ordinary');

    await t.test('Endpoint must belong to the client', async () => {
      const clients = [];
      try {
        const bare = createClient();
        clients.push(bare);
        const missing = await domain.call.join(bare, {
          call: 'none',
          endpoint: 'z-ada:1',
          nick: 'ada',
        });
        isCode(missing, 'call/forbidden');
        const ada = person(clients, 'z-ada');
        const foreign = await begin(ada, 'general', 'z-bob:1');
        isCode(foreign, 'call/forbidden');
      } finally {
        await done(clients);
      }
    });

    await t.test('Start and join', async () => {
      const clients = [];
      try {
        const ada = person(clients, 's-ada');
        const bob = person(clients, 's-bob');
        const absent = await enter(ada, 'missing', 's-ada:1');
        isCode(absent, 'call/not-found');
        const opened = await begin(ada, 'room', 's-ada:1', {
          nick: 'n'.repeat(40),
          title: 't'.repeat(80),
        });
        const id = opened.state.call;
        node.assert.strictEqual(opened.state.version, 1);
        node.assert.strictEqual(opened.state.policy, 'link');
        node.assert.strictEqual(opened.state.chat, rooms.get('room'));
        node.assert.strictEqual(opened.state.title.length, 64);
        node.assert.strictEqual(opened.state.participants[0].nick.length, 32);
        node.assert.strictEqual(opened.state.participants[0].admin, true);
        node.assert.ok(opened.token);
        const cards = await domain.call.active(ada);
        node.assert.strictEqual(cards.length, 1);
        node.assert.strictEqual(cards[0].count, 1);
        node.assert.strictEqual(cards[0].call, id);
        const shown = await domain.call.active(bob, { call: id });
        node.assert.strictEqual(shown[0]?.chat, rooms.get('room'));
        const joined = await enter(bob, id, 's-bob:1', {
          token: opened.token,
        });
        node.assert.strictEqual(joined.status, 'joined');
        node.assert.strictEqual(joined.state.version, 2);
        node.assert.strictEqual(joined.state.participants.length, 2);
        node.assert.strictEqual(joined.state.lobby.length, 0);
        node.assert.strictEqual(row(joined.state, 's-bob:1').admin, false);
        node.assert.ok(Object.isFrozen(last(ada, 'call/state').data));
        const live = named(ada, 'call/active');
        node.assert.ok(live.some((event) => event.data.count === 2));
        node.assert.strictEqual(
          await domain.call.leave(bob, { call: id, endpoint: 's-bob:1' }),
          true,
        );
        node.assert.strictEqual(domain.call.calls.get(id).participants.size, 1);
        const lobby = await enter(bob, id, 's-bob:1');
        node.assert.strictEqual(lobby.status, 'lobby');
        node.assert.strictEqual(lobby.state, undefined);
        node.assert.strictEqual(last(ada, 'call/state').data.lobby.length, 1);
        node.assert.strictEqual(await domain.call.end(ada, { call: id }), true);
        node.assert.strictEqual(last(ada, 'call/ended').data.by, 's-ada');
        node.assert.strictEqual(last(bob, 'call/ended').data.call, id);
        const ended = last(ada, 'call/active').data;
        node.assert.strictEqual(ended.ended, true);
        node.assert.strictEqual(ended.count, 0);
        node.assert.strictEqual(domain.call.calls.has(id), false);
      } finally {
        await done(clients);
      }
    });

    await t.test(
      'Public chat calls follow who may write and read',
      async () => {
        const clients = [];
        try {
          const ada = person(clients, 'v-ada');
          const bob = person(clients, 'v-bob');
          const opened = await begin(ada, 'general', 'v-ada:1');
          const id = opened.state.call;
          const seen = await domain.call.active(bob);
          node.assert.ok(seen.some((one) => one.call === id));
          const absent = await begin(ada, 'v-room', 'v-ada:2');
          isCode(absent, 'call/forbidden');
          const feed = await begin(ada, 'news', 'v-ada:3');
          isCode(feed, 'call/forbidden');
          const member = await ownedBy('v-ada', 'v-closing');
          try {
            const later = await begin(ada, 'v-closing', 'v-ada:4');
            const call = later.state.call;
            isCode(await enter(bob, call, 'v-bob:1'), 'call/not-found');
            const token = { token: later.token };
            const linked = await enter(bob, call, 'v-bob:2', token);
            isCode(linked, 'call/not-found');
            const unseen = await domain.call.active(bob, { call, ...token });
            node.assert.deepStrictEqual(unseen, []);
          } finally {
            await member();
          }
        } finally {
          await done(clients);
        }
      },
    );

    await t.test('A live chat returns call/exists', async () => {
      const clients = [];
      const restore = patch({ maxCallsPerPeer: 1 });
      try {
        const ada = person(clients, 'e-ada');
        const first = await begin(ada, 'one', 'e-ada:1');
        const again = await begin(ada, 'one', 'e-ada:2');
        isCode(again, 'call/exists');
        node.assert.strictEqual(again.cause, first.state.call);
        const other = await begin(ada, 'two', 'e-ada:3');
        isCode(other, 'call/forbidden');
      } finally {
        restore();
        await done(clients);
      }
    });

    await t.test('Admission follows policy, token, and lock', async () => {
      const clients = [];
      let restore = null;
      try {
        const host = person(clients, 'm-host');
        const token = person(clients, 'm-tok');
        const other = person(clients, 'm-out');
        const owner = person(clients, 'm-own');
        const expect = {
          open: { token: 'joined', other: 'joined' },
          link: { token: 'joined', other: 'lobby' },
          approval: { token: 'lobby', other: 'lobby' },
        };
        for (const policy of ['open', 'link', 'approval']) {
          const opened = await begin(host, `room-${policy}`, 'm-host:1', {
            policy,
          });
          const id = opened.state.call;
          const admin = await enter(host, id, `m-host:${policy}`, {
            token: opened.token,
          });
          node.assert.strictEqual(admin.status, 'joined');
          const withToken = await enter(token, id, `m-tok:${policy}`, {
            token: opened.token,
          });
          node.assert.strictEqual(withToken.status, expect[policy].token);
          const plain = await enter(other, id, `m-out:${policy}`);
          node.assert.strictEqual(plain.status, expect[policy].other);
          if (expect[policy].token === 'joined') {
            node.assert.strictEqual(withToken.state.lobby.length, 0);
          }
          await domain.call.end(host, { call: id });
        }
        const opened = await begin(host, 'room-lock', 'm-host:lock');
        const id = opened.state.call;
        await domain.call.host(host, { call: id, action: 'lock' });
        isCode(
          await enter(token, id, 'm-tok:lock', { token: opened.token }),
          'call/locked',
        );
        isCode(await enter(other, id, 'm-out:lock'), 'call/locked');
        node.assert.strictEqual(domain.call.calls.get(id).lobby.size, 0);
        const admin = await enter(host, id, 'm-host:lock2');
        node.assert.strictEqual(admin.status, 'joined');
        await domain.call.end(host, { call: id });
        restore = await ownedBy('m-own', 'room-own');
        const owned = await begin(host, 'room-own', 'm-host:own', {
          policy: 'approval',
        });
        const ownedId = owned.state.call;
        const asOwner = await enter(owner, ownedId, 'm-own:1');
        node.assert.strictEqual(asOwner.status, 'joined');
        node.assert.strictEqual(row(asOwner.state, 'm-own:1').admin, true);
        await domain.call.end(host, { call: ownedId });
      } finally {
        if (restore) await restore();
        await done(clients);
      }
    });

    await t.test('An omitted policy follows the config', async () => {
      const clients = [];
      const restore = patch({ defaultPolicy: 'approval' });
      try {
        const ada = person(clients, 'p-ada');
        const bob = person(clients, 'p-bob');
        const opened = await begin(ada, 'policy', 'p-ada:1');
        const id = opened.state.call;
        node.assert.strictEqual(opened.state.policy, 'approval');
        const knock = await enter(bob, id, 'p-bob:1', {
          token: opened.token,
        });
        node.assert.strictEqual(knock.status, 'lobby');
        const read = await domain.call.link(ada, { call: id });
        node.assert.strictEqual(read.token, opened.token);
        const again = await domain.call.link(ada, { call: id });
        node.assert.strictEqual(again.token, read.token);
      } finally {
        restore();
        await done(clients);
      }
    });

    await t.test('Lobby admit and deny', async () => {
      const clients = [];
      try {
        const ada = person(clients, 'l-ada');
        const bob = person(clients, 'l-bob');
        const cam = person(clients, 'l-cam');
        const opened = await begin(ada, 'lobby', 'l-ada:1');
        const id = opened.state.call;
        const knock = await enter(bob, id, 'l-bob:1');
        node.assert.strictEqual(knock.status, 'lobby');
        node.assert.strictEqual(named(bob, 'call/state').length, 0);
        const listed = last(ada, 'call/state').data.lobby[0];
        node.assert.strictEqual(listed.endpoint, 'l-bob:1');
        node.assert.strictEqual(listed.peer, 'l-bob');
        node.assert.strictEqual(typeof listed.knocked, 'number');
        bob.events.length = 0;
        node.assert.strictEqual(
          await domain.call.admit(ada, { call: id, endpoint: 'missing' }),
          true,
        );
        node.assert.strictEqual(bob.events.length, 0);
        node.assert.strictEqual(
          await domain.call.deny(ada, { call: id, endpoint: 'l-bob:1' }),
          true,
        );
        node.assert.deepStrictEqual(last(bob, 'call/denied').data, {
          call: id,
          endpoint: 'l-bob:1',
        });
        node.assert.strictEqual(domain.call.calls.get(id).lobby.size, 0);
        await enter(bob, id, 'l-bob:1');
        node.assert.strictEqual(
          await domain.call.admit(ada, { call: id, endpoint: 'l-bob:1' }),
          true,
        );
        const admitted = last(bob, 'call/admitted').data;
        node.assert.strictEqual(admitted.endpoint, 'l-bob:1');
        node.assert.ok(row(admitted.state, 'l-bob:1'));
        node.assert.strictEqual(domain.call.calls.get(id).lobby.size, 0);
        await enter(cam, id, 'l-cam:1');
        isCode(
          await domain.call.deny(bob, { call: id, endpoint: 'l-cam:1' }),
          'call/admin-only',
        );
        node.assert.strictEqual(
          await domain.call.deny(ada, { call: id, endpoint: 'l-cam:1' }),
          true,
        );
      } finally {
        await done(clients);
      }
    });

    await t.test('A full call rejects a join and accepts a knock', async () => {
      const clients = [];
      const restore = patch({ maxParticipants: 2 });
      try {
        const ada = person(clients, 'f-ada');
        const bob = person(clients, 'f-bob');
        const cam = person(clients, 'f-cam');
        const opened = await begin(ada, 'full', 'f-ada:1');
        const id = opened.state.call;
        const joined = await enter(bob, id, 'f-bob:1', {
          token: opened.token,
        });
        node.assert.strictEqual(joined.status, 'joined');
        isCode(await enter(ada, id, 'f-ada:2'), 'call/full');
        const knock = await enter(cam, id, 'f-cam:1');
        node.assert.strictEqual(knock.status, 'lobby');
        node.assert.strictEqual(domain.call.calls.get(id).participants.size, 2);
        isCode(
          await domain.call.admit(ada, { call: id, endpoint: 'f-cam:1' }),
          'call/full',
        );
        node.assert.strictEqual(domain.call.calls.get(id).lobby.size, 1);
      } finally {
        restore();
        await done(clients);
      }
    });

    await t.test('Camera and screen limits', async () => {
      const clients = [];
      const restore = patch({ maxCameras: 1, maxScreens: 1 });
      try {
        const ada = person(clients, 'c-ada');
        const bob = person(clients, 'c-bob');
        const opened = await begin(ada, 'media', 'c-ada:1', {
          policy: 'open',
        });
        const id = opened.state.call;
        await enter(bob, id, 'c-bob:1');
        node.assert.strictEqual(
          await domain.call.update(ada, {
            call: id,
            endpoint: 'c-ada:1',
            camera: true,
          }),
          true,
        );
        isCode(
          await domain.call.update(bob, {
            call: id,
            endpoint: 'c-bob:1',
            camera: true,
          }),
          'call/limit',
        );
        const guest = domain.call.calls.get(id).participants.get('c-bob:1');
        node.assert.strictEqual(guest.camera, false);
        node.assert.strictEqual(
          await domain.call.update(ada, {
            call: id,
            endpoint: 'c-ada:1',
            camera: true,
          }),
          true,
        );
        node.assert.strictEqual(
          await domain.call.update(bob, {
            call: id,
            endpoint: 'c-bob:1',
            screen: true,
          }),
          true,
        );
        isCode(
          await domain.call.update(ada, {
            call: id,
            endpoint: 'c-ada:1',
            screen: true,
          }),
          'call/limit',
        );
        node.assert.strictEqual(
          await domain.call.update(bob, {
            call: id,
            endpoint: 'c-bob:1',
            title: 'x'.repeat(60),
            hand: true,
          }),
          true,
        );
        node.assert.strictEqual(guest.title.length, 48);
        node.assert.ok(guest.hand > 0);
      } finally {
        restore();
        await done(clients);
      }
    });

    await t.test('Signal and update rates', async () => {
      const clients = [];
      const restore = patch({ signalRate: 1e-6, updateRate: 1e-6 });
      try {
        const ada = person(clients, 'r-ada');
        const bob = person(clients, 'r-bob');
        const opened = await begin(ada, 'rates', 'r-ada:1', {
          policy: 'open',
        });
        const id = opened.state.call;
        await enter(bob, id, 'r-bob:1');
        isCode(
          await domain.call.update(ada, {
            call: id,
            endpoint: 'r-ada:9',
            mic: true,
          }),
          'call/not-joined',
        );
        let updates = 0;
        for (let i = 0; i < 10; i++) {
          const result = await domain.call.update(ada, {
            call: id,
            endpoint: 'r-ada:1',
            mic: i % 2 === 0,
          });
          if (result === true) updates += 1;
        }
        node.assert.strictEqual(updates, 10);
        isCode(
          await domain.call.update(ada, {
            call: id,
            endpoint: 'r-ada:1',
            mic: true,
          }),
          'call/rate',
        );
        const message = { source: 'r-ada:1', target: 'r-bob:1' };
        let signals = 0;
        for (let i = 0; i < 200; i++) {
          const result = await domain.call.signal(ada, {
            call: id,
            from: 'r-ada:1',
            to: 'r-bob:1',
            message,
          });
          if (result === true) signals += 1;
        }
        node.assert.strictEqual(signals, 200);
        isCode(
          await domain.call.signal(ada, {
            call: id,
            from: 'r-ada:1',
            to: 'r-bob:1',
            message,
          }),
          'call/rate',
        );
      } finally {
        restore();
        await done(clients);
      }
    });

    await t.test('A clock set back refuses no signal', async () => {
      const clients = [];
      const { now } = Date;
      try {
        const ada = person(clients, 'k-ada');
        const bob = person(clients, 'k-bob');
        const opened = await begin(ada, 'rates', 'k-ada:1', {
          policy: 'open',
        });
        const call = opened.state.call;
        await enter(bob, call, 'k-bob:1');
        const message = { source: 'k-ada:1', target: 'k-bob:1' };
        const signal = { call, from: 'k-ada:1', to: 'k-bob:1', message };
        for (const step of [30000, 60 * 60 * 1000]) {
          let last = true;
          for (let i = 0; i < 2000 && last === true; i++) {
            last = await domain.call.signal(ada, signal);
          }
          isCode(last, 'call/rate');
          Date.now = () => now() - step;
          await metarhia.metautil.delay(50);
          node.assert.strictEqual(await domain.call.signal(ada, signal), true);
        }
      } finally {
        Date.now = now;
        await done(clients);
      }
    });

    await t.test('Signal envelope is rejected', async () => {
      const clients = [];
      try {
        const ada = person(clients, 'g-ada');
        const bob = person(clients, 'g-bob');
        const opened = await begin(ada, 'wire', 'g-ada:1', {
          policy: 'open',
        });
        const id = opened.state.call;
        await enter(bob, id, 'g-bob:1');
        const message = {
          protocol: 'metacom:rtc',
          source: 'g-ada:1',
          target: 'g-bob:1',
          description: { type: 'offer', sdp: 'v=0' },
        };
        bob.events.length = 0;
        node.assert.strictEqual(
          await domain.call.signal(ada, {
            call: id,
            from: 'g-ada:1',
            to: 'g-bob:1',
            message,
          }),
          true,
        );
        node.assert.deepStrictEqual(last(bob, 'call/signal').data, {
          call: id,
          from: 'g-ada:1',
          to: 'g-bob:1',
          message,
        });
        isCode(
          await domain.call.signal(ada, {
            call: id,
            from: 'g-ada:1',
            to: 'g-bob:1',
            message: { source: 'g-bob:1', target: 'g-bob:1' },
          }),
          'call/forbidden',
        );
        isCode(
          await domain.call.signal(ada, {
            call: id,
            from: 'g-ada:1',
            to: 'g-bob:1',
            message: { source: 'g-ada:1', target: 'g-ada:1' },
          }),
          'call/forbidden',
        );
        isCode(
          await domain.call.signal(ada, {
            call: id,
            from: 'g-ada:1',
            to: 'g-bob:1',
            message: {
              source: 'g-ada:1',
              target: 'g-bob:1',
              blob: 'x'.repeat(70000),
            },
          }),
          'call/forbidden',
        );
        isCode(
          await domain.call.signal(ada, {
            call: id,
            from: 'g-ada:1',
            to: 'g-bob:missing',
            message: {
              source: 'g-ada:1',
              target: 'g-bob:missing',
            },
          }),
          'call/not-joined',
        );
        isCode(
          await domain.call.signal(ada, {
            call: id,
            from: 'g-bob:1',
            to: 'g-ada:1',
            message: { source: 'g-bob:1', target: 'g-ada:1' },
          }),
          'call/forbidden',
        );
        isCode(
          await domain.call.signal(bob, {
            call: id,
            from: 'g-bob:9',
            to: 'g-ada:1',
            message: { source: 'g-bob:9', target: 'g-ada:1' },
          }),
          'call/not-joined',
        );
      } finally {
        await done(clients);
      }
    });

    await t.test('Liveness sweep drops silent endpoints', async () => {
      const clients = [];
      const restore = patch({ timeoutMs: 1000 });
      try {
        const ada = person(clients, 'v-ada');
        const bob = person(clients, 'v-bob');
        const opened = await begin(ada, 'live', 'v-ada:1', {
          policy: 'open',
        });
        const id = opened.state.call;
        await enter(bob, id, 'v-bob:1');
        isCode(
          await domain.call.ping(ada, { call: id, endpoint: 'v-ada:9' }),
          'call/not-joined',
        );
        node.assert.strictEqual(
          await domain.call.ping(ada, { call: id, endpoint: 'v-ada:1' }),
          true,
        );
        await domain.call.sweep();
        node.assert.strictEqual(domain.call.calls.get(id).participants.size, 2);
        const state = domain.call.calls.get(id);
        state.participants.get('v-bob:1').seen = Date.now() - 1001;
        await domain.call.sweep();
        node.assert.strictEqual(state.participants.has('v-bob:1'), false);
        node.assert.strictEqual(state.participants.has('v-ada:1'), true);
        node.assert.strictEqual(domain.call.calls.has(id), true);
        state.participants.get('v-ada:1').seen = Date.now() - 1001;
        await domain.call.sweep();
        node.assert.strictEqual(domain.call.calls.has(id), false);
        node.assert.strictEqual(last(ada, 'call/ended').data.by, '');
      } finally {
        restore();
        await done(clients);
      }
    });

    await t.test('Client close drops endpoints and knocks', async () => {
      const clients = [];
      try {
        const ada = person(clients, 'x-ada');
        const bob = person(clients, 'x-bob');
        const opened = await begin(ada, 'close', 'x-ada:1');
        const id = opened.state.call;
        await enter(bob, id, 'x-bob:1');
        node.assert.strictEqual(domain.call.calls.get(id).lobby.size, 1);
        bob.close();
        await domain.call.drop(bob);
        node.assert.strictEqual(domain.call.calls.get(id).lobby.size, 0);
        node.assert.strictEqual(domain.call.endpoints.has('x-bob:1'), false);
        node.assert.strictEqual(domain.call.calls.has(id), true);
        ada.close();
        await domain.call.drop(ada);
        node.assert.strictEqual(domain.call.calls.has(id), false);
        node.assert.strictEqual(domain.call.endpoints.has('x-ada:1'), false);
      } finally {
        await done(clients);
      }
    });

    await t.test('Resume recreates a lost call from its card', async () => {
      const ada = await kit.user('call-resume-ada');
      const cam = await kit.user('call-resume-cam');
      const host = await kit.login(ada, 'a');
      const other = await kit.login(cam, 'a');
      const made = await kit.found(ada, 'a', { mode: 'open' });
      const general = made.scope;
      const founded = { chat: general, ops: [made.text] };
      node.assert.ok(!isRefused(await domain.chats.append(host, founded)));
      const append = async (user, fields) => {
        const text = await kit.write(user, 'a', { scope: general, ...fields });
        const client = user === ada ? host : other;
        const reply = await domain.chats.append(client, {
          chat: general,
          ops: [text],
        });
        node.assert.strictEqual(reply.results[0].status, 'stored');
      };
      const card = (user, call) =>
        append(user, {
          type: 'call',
          opId: call,
          body: { call, title: 'Call', nick: 'n', timestamp: 1 },
        });
      const endpoint = point(ada, 'a');
      try {
        const opened = await begin(host, general, endpoint, {
          policy: 'open',
        });
        const id = opened.state.call;
        const started = opened.state.started;
        const token = opened.token;
        await card(ada, id);
        crash();
        const args = { resume: true, chat: general, started };
        const asHost = { ...args, host: ada.userId };
        isCode(
          await enter(other, id, point(cam, 'a'), asHost),
          'call/not-found',
        );
        isCode(
          await enter(host, id, endpoint, { resume: true }),
          'call/not-found',
        );
        const restored = await enter(host, id, endpoint, asHost);
        node.assert.strictEqual(restored.status, 'joined');
        node.assert.strictEqual(restored.state.call, id);
        node.assert.strictEqual(restored.state.host, ada.userId);
        node.assert.strictEqual(restored.state.policy, 'link');
        node.assert.strictEqual(restored.state.started, started);
        const linked = await domain.call.link(host, { call: id });
        node.assert.notStrictEqual(linked.token, token);
        crash();
        const asCam = { ...args, host: cam.userId };
        isCode(
          await enter(other, id, point(cam, 'a'), asCam),
          'call/forbidden',
        );
        const unknown = kit.randomId();
        isCode(await enter(host, unknown, endpoint, asHost), 'call/forbidden');
        await append(ada, { type: 'end', target: id, body: { at: 2 } });
        isCode(await enter(host, id, endpoint, asHost), 'call/forbidden');
        const pair = {
          ...asCam,
          chat: pairOf(ada, { userId: 'f'.repeat(64) }),
        };
        isCode(
          await enter(other, unknown, point(cam, 'a', 2), pair),
          'call/forbidden',
        );
      } finally {
        await done([host, other]);
      }
    });

    await t.test('Direct calls ring, decline, and time out', async () => {
      const restore = patch({ ringMs: 40 });
      const ada = await kit.user('call-ring-ada');
      const bob = await kit.user('call-ring-bob');
      const zoe = await kit.user('call-ring-zoe');
      const { clients } = await kit.direct(ada, bob);
      const caller = clients[0];
      const callee = clients[1];
      const third = await kit.login(zoe, 'a');
      const chat = pairOf(ada, bob);
      try {
        isCode(await begin(third, chat, point(zoe, 'a')), 'call/forbidden');
        caller.events.length = 0;
        callee.events.length = 0;
        const from = point(ada, 'a');
        const declined = await begin(caller, chat, from, { nick: 'ada' });
        const declinedId = declined.state.call;
        node.assert.deepStrictEqual(last(callee, 'call/ring').data, {
          call: declinedId,
          chat,
          from: { peer: ada.userId, nick: 'ada' },
        });
        node.assert.strictEqual(
          await domain.call.decline(callee, { call: declinedId }),
          true,
        );
        node.assert.deepStrictEqual(last(caller, 'call/ringing').data, {
          call: declinedId,
          state: 'declined',
        });
        node.assert.strictEqual(domain.call.calls.has(declinedId), false);
        caller.events.length = 0;
        const missed = await begin(caller, chat, from, { nick: 'ada' });
        const missedId = missed.state.call;
        await wait(150);
        node.assert.deepStrictEqual(last(caller, 'call/ringing').data, {
          call: missedId,
          state: 'missed',
        });
        node.assert.strictEqual(domain.call.calls.has(missedId), false);
        caller.events.length = 0;
        const opened = await begin(caller, chat, from, { nick: 'ada' });
        const id = opened.state.call;
        const joined = await enter(callee, id, point(bob, 'a'));
        node.assert.strictEqual(joined.status, 'joined');
        node.assert.strictEqual(domain.call.calls.get(id).lobby.size, 0);
        await wait(150);
        node.assert.strictEqual(named(caller, 'call/ringing').length, 0);
        node.assert.strictEqual(domain.call.calls.has(id), true);
        isCode(await enter(third, id, point(zoe, 'a')), 'call/forbidden');
      } finally {
        restore();
        await done([caller, callee, third]);
      }
    });

    await t.test('A group call is for members; readers listen', async () => {
      const names = ['owner', 'admin', 'member', 'reader', 'outsider'];
      const users = {};
      const clients = {};
      for (const name of names) {
        users[name] = await kit.user(`call-group-${name}`);
        clients[name] = await kit.login(users[name], 'a');
      }
      const at = (name) => point(users[name], 'a');
      const byUser = (left, right) => (left.userId < right.userId ? -1 : 1);
      const roster = (scope, prior, add, remove = []) => {
        const added = add.map((pair) => ({
          userId: users[pair[0]].userId,
          role: pair[1],
        }));
        const removed = remove.map((name) => users[name].userId).toSorted();
        const body = { prior, add: added.toSorted(byUser), remove: removed };
        return kit.write(users.owner, 'a', { scope, type: 'members', body });
      };
      const append = async (scope, text) => {
        const ops = [text];
        const reply = await domain.chats.append(clients.owner, {
          chat: scope,
          ops,
        });
        node.assert.strictEqual(reply.results[0].status, 'stored');
      };
      const until = async (check) => {
        for (let i = 0; i < 100 && !check(); i++) await wait(10);
        return check();
      };
      const roles = [
        ['admin', 'admin'],
        ['member', 'member'],
        ['reader', 'reader'],
      ];
      const add = roles.map(([name, role]) => [users[name], role]);
      const made = await kit.found(users.owner, 'a', { mode: 'ordinary', add });
      const { scope } = made;
      await append(scope, made.text);
      try {
        isCode(
          await begin(clients.outsider, scope, at('outsider')),
          'call/forbidden',
        );
        isCode(
          await begin(clients.reader, scope, at('reader')),
          'call/forbidden',
        );
        const opened = await begin(clients.member, scope, at('member'), {
          policy: 'open',
        });
        const id = opened.state.call;
        node.assert.strictEqual(opened.state.chat, scope);
        const seen = (list) => list.some((one) => one.call === id);
        node.assert.ok(seen(await domain.call.active(clients.reader)));
        const strange = await domain.call.active(clients.outsider, {
          call: id,
          token: opened.token,
        });
        node.assert.strictEqual(seen(strange), false);
        isCode(
          await enter(clients.outsider, id, at('outsider'), {
            token: opened.token,
          }),
          'call/not-found',
        );
        const leader = await enter(clients.admin, id, at('admin'));
        node.assert.strictEqual(row(leader.state, at('admin')).admin, true);
        const listening = await enter(clients.reader, id, at('reader'));
        node.assert.strictEqual(listening.status, 'joined');
        const speak = { call: id, endpoint: at('reader'), mic: true };
        isCode(
          await domain.call.update(clients.reader, speak),
          'call/forbidden',
        );
        const unmute = { call: id, endpoint: at('member'), mic: true };
        node.assert.strictEqual(
          await domain.call.update(clients.member, unmute),
          true,
        );
        const { roster: prior } = await domain.chats.groupOf(scope);
        const change = [['member', 'reader']];
        await append(scope, await roster(scope, prior, change, ['admin']));
        const state = domain.call.calls.get(id);
        const gone = () => !state.participants.has(at('admin'));
        node.assert.ok(await until(gone));
        node.assert.strictEqual(
          last(clients.admin, 'call/removed').data.call,
          id,
        );
        node.assert.strictEqual(
          state.participants.get(at('member')).mic,
          false,
        );
        isCode(
          await domain.call.update(clients.member, unmute),
          'call/forbidden',
        );
        isCode(await enter(clients.admin, id, at('admin')), 'call/not-found');
        node.assert.strictEqual(state.host, '');
        const rotate = { call: id, rotate: true };
        isCode(
          await domain.call.link(clients.member, rotate),
          'call/admin-only',
        );
        const lock = { call: id, action: 'lock' };
        isCode(await domain.call.host(clients.member, lock), 'call/admin-only');
        node.assert.strictEqual(
          await domain.call.host(clients.owner, lock),
          true,
        );
      } finally {
        await done(Object.values(clients));
      }
    });

    await t.test('Only strict peer pairs are direct chats', async () => {
      const clients = [];
      try {
        const ada = person(clients, 'e-ada');
        const loose = [
          'direct:e-ada_e-bob',
          `direct:${'a'.repeat(64)}_${ADA}`,
          `direct:${BOB}_${ADA}`,
        ];
        for (const [i, chat] of loose.entries()) {
          isCode(await begin(ada, chat, `e-ada:${i + 1}`), 'call/forbidden');
        }
      } finally {
        await done(clients);
      }
    });

    const device = (letter) => letter.repeat(64);
    const principalOf = (deviceId) => ({
      userId: 'd'.repeat(64),
      deviceId,
      kind: 'full',
      admin: true,
      role: 'client',
      sessionId: 'session',
    });
    const trusted = (clients, id, fields = {}) => {
      admit(fields.userId ?? principalOf(id).userId, fields.deviceId ?? id);
      const client = createClient();
      clients.push(client);
      const state = domain.auth.stateOf(client);
      domain.auth.attach(client, state, { ...principalOf(id), ...fields });
      domain.presence.announce(client, { peer: id, nick: 'n' });
      return client;
    };

    await t.test('Calls follow the authenticated identity', async () => {
      const clients = [];
      try {
        const ada = trusted(clients, device('a'));
        const bob = trusted(clients, device('b'));
        const mallory = person(clients, 'mallory');
        const opened = await begin(ada, 'room', `${device('a')}:1`, {
          policy: 'open',
        });
        node.assert.strictEqual(
          opened.state.host,
          principalOf(device('a')).userId,
        );
        const id = opened.state.call;
        const forged = `${device('a')}:2`;
        isCode(await enter(bob, id, forged), 'call/forbidden');
        isCode(await enter(mallory, id, forged), 'call/forbidden');
        const spoof = person(clients, 'spoof');
        node.assert.strictEqual(
          domain.presence.announce(spoof, { peer: device('a'), nick: 'x' }),
          false,
        );
        isCode(await enter(spoof, id, `${device('a')}:3`), 'call/forbidden');
        const joined = await enter(bob, id, `${device('b')}:1`);
        node.assert.strictEqual(joined.status, 'joined');
        const text = JSON.stringify(joined.state);
        for (const secret of ['perms', 'userId', 'sessionId']) {
          node.assert.strictEqual(text.includes(secret), false);
        }
        domain.auth.close(ada, 'revoked');
        isCode(await begin(ada, 'other', `${device('a')}:4`), 'call/forbidden');
      } finally {
        await done(clients);
      }
    });

    await t.test('The first linked device answers a logical call', async () => {
      const ada = await kit.user('call-link-ada');
      const bob = await kit.user('call-link-bob');
      await kit.add(bob, 'c');
      await kit.add(bob, 's', 'storage');
      const eve = await kit.user('call-link-eve');
      const { clients } = await kit.direct(ada, bob);
      const caller = clients[0];
      const first = clients[1];
      const second = await kit.login(bob, 'c');
      const relay = await kit.login(bob, 's');
      const stranger = await kit.login(eve, 'a');
      const chat = pairOf(ada, bob);
      try {
        const unseen = pairOf(ada, eve);
        isCode(await begin(caller, unseen, point(ada, 'a')), 'call/forbidden');
        const opened = await begin(caller, chat, point(ada, 'a'));
        const id = opened.state.call;
        node.assert.strictEqual(opened.state.host, ada.userId);
        for (const client of [first, second]) {
          node.assert.strictEqual(last(client, 'call/ring').data.call, id);
        }
        for (const client of [relay, stranger]) {
          node.assert.strictEqual(named(client, 'call/ring').length, 0);
          const active = await domain.call.active(client);
          node.assert.strictEqual(
            active.some((one) => one.call === id),
            false,
          );
        }
        const devices = [
          { client: first, endpoint: point(bob, 'a'), label: 'a' },
          { client: second, endpoint: point(bob, 'c'), label: 'c' },
        ];
        const results = await Promise.all(
          devices.map((one) => enter(one.client, id, one.endpoint)),
        );
        const answered = results.findIndex((one) => one.status === 'joined');
        node.assert.ok(answered >= 0);
        isCode(results[1 - answered], 'call/already-joined');
        const winner = devices[answered];
        const loser = devices[1 - answered];
        node.assert.deepStrictEqual(last(loser.client, 'call/ringing').data, {
          call: id,
          state: 'accepted',
        });
        const denied = await enter(stranger, id, point(eve, 'a'));
        isCode(denied, 'call/forbidden');
        const source = { call: id, endpoint: winner.endpoint };
        const target = bob.devices[loser.label].deviceId;
        const offered = domain.call.handoff(winner.client, source);
        node.assert.deepStrictEqual(
          offered.map(({ deviceId }) => deviceId),
          [target],
        );
        node.assert.strictEqual(
          domain.call.handoff(winner.client, { ...source, target }),
          true,
        );
        const { token } = last(loser.client, 'call/handoff').data;
        isCode(
          await enter(caller, id, point(ada, 'a', 2), { handoff: token }),
          'call/forbidden',
        );
        node.assert.ok(domain.call.member(winner.client, source));
        const moved = await enter(loser.client, id, loser.endpoint, {
          handoff: token,
        });
        node.assert.strictEqual(moved.status, 'joined');
        node.assert.strictEqual(
          domain.call.member(winner.client, source),
          false,
        );
        const now = { call: id, endpoint: loser.endpoint };
        node.assert.ok(domain.call.member(loser.client, now));
        const transferred = last(winner.client, 'call/transferred');
        node.assert.strictEqual(transferred.data.call, id);
        const again = `${target}:2`;
        isCode(
          await enter(loser.client, id, again, { handoff: token }),
          'call/forbidden',
        );
      } finally {
        await done([caller, first, second, relay, stranger]);
      }
    });

    await t.test('Join backstage applies to new guests only', async () => {
      const clients = [];
      const restore = await ownedBy('st-owner', 'studio-join');
      try {
        const host = person(clients, 'st-host');
        const cohost = person(clients, 'st-cohost');
        const guest = person(clients, 'st-guest');
        const owner = person(clients, 'st-owner');
        const opened = await begin(host, 'studio-join', 'st-host:1', {
          policy: 'open',
        });
        const call = opened.state.call;
        const set = (client, value) =>
          domain.call.host(client, { call, action: 'joinBackstage', value });
        node.assert.strictEqual(opened.state.joinBackstage, false);
        await enter(cohost, call, 'st-cohost:1');
        await domain.call.host(host, {
          call,
          action: 'promote',
          target: 'st-cohost:1',
        });
        isCode(await set(guest, true), 'call/admin-only');
        isCode(await set(host, 'true'), 'call/bad-action');
        isCode(await set(host), 'call/bad-action');
        node.assert.strictEqual(
          last(host, 'call/state').data.joinBackstage,
          false,
        );
        node.assert.strictEqual(await set(cohost, true), true);
        node.assert.strictEqual(
          last(host, 'call/state').data.joinBackstage,
          true,
        );
        const joined = await enter(guest, call, 'st-guest:1');
        node.assert.strictEqual(joined.state.joinBackstage, true);
        node.assert.strictEqual(row(joined.state, 'st-guest:1').stage, false);
        isCode(await set(guest, false), 'call/admin-only');
        const first = named(guest, 'call/state')[0].data;
        node.assert.strictEqual(row(first, 'st-guest:1').stage, false);
        for (const admin of [host, cohost]) {
          const endpoint = `${domain.presence.owners.get(admin)}:2`;
          const view = (await enter(admin, call, endpoint)).state;
          node.assert.strictEqual(row(view, endpoint).stage, true);
        }
        const own = (await enter(owner, call, 'st-owner:1')).state;
        node.assert.strictEqual(row(own, 'st-owner:1').admin, true);
        node.assert.strictEqual(row(own, 'st-owner:1').stage, false);
        const again = await enter(cohost, call, 'st-cohost:1');
        node.assert.strictEqual(again.state.joinBackstage, true);
        node.assert.strictEqual(row(again.state, 'st-cohost:1').stage, true);
        node.assert.strictEqual(await set(host, false), true);
        const after = last(guest, 'call/state').data;
        node.assert.strictEqual(after.joinBackstage, false);
        node.assert.strictEqual(row(after, 'st-guest:1').stage, false);
        const next = (await enter(guest, call, 'st-guest:2')).state;
        node.assert.strictEqual(row(next, 'st-guest:2').stage, true);
      } finally {
        await restore();
        await done(clients);
      }
    });

    await t.test(
      'Admission uses the current join backstage setting',
      async () => {
        const clients = [];
        try {
          const host = person(clients, 'sa-host');
          const guest = person(clients, 'sa-guest');
          const opened = await begin(host, 'studio-lobby', 'sa-host:1', {
            policy: 'approval',
          });
          const call = opened.state.call;
          const endpoint = 'sa-guest:1';
          node.assert.strictEqual(
            (await enter(guest, call, endpoint)).status,
            'lobby',
          );
          await domain.call.host(host, {
            call,
            action: 'joinBackstage',
            value: true,
          });
          node.assert.strictEqual(
            await domain.call.admit(host, { call, endpoint }),
            true,
          );
          const published = named(guest, 'call/state')[0].data;
          const admitted = last(guest, 'call/admitted').data.state;
          for (const view of [published, admitted]) {
            node.assert.strictEqual(view.joinBackstage, true);
            node.assert.strictEqual(row(view, endpoint).stage, false);
          }
        } finally {
          await done(clients);
        }
      },
    );

    await t.test('Host mute, remove, lock, policy, and spotlight', async () => {
      const clients = [];
      try {
        const ada = person(clients, 'h-ada');
        const bob = person(clients, 'h-bob');
        const cam = person(clients, 'h-cam');
        const zoe = person(clients, 'h-zoe');
        const opened = await begin(ada, 'studio', 'h-ada:1', {
          policy: 'open',
        });
        const id = opened.state.call;
        await enter(bob, id, 'h-bob:1');
        isCode(
          await domain.call.host(bob, { call: id, action: 'lock' }),
          'call/admin-only',
        );
        await domain.call.update(bob, {
          call: id,
          endpoint: 'h-bob:1',
          mic: true,
          hand: true,
        });
        bob.events.length = 0;
        node.assert.strictEqual(
          await domain.call.host(ada, {
            call: id,
            action: 'mute',
            target: 'h-bob:1',
          }),
          true,
        );
        node.assert.deepStrictEqual(last(bob, 'call/request').data, {
          call: id,
          endpoint: 'h-bob:1',
          action: 'mute',
          by: 'h-ada',
        });
        const guest = domain.call.calls.get(id).participants.get('h-bob:1');
        node.assert.strictEqual(guest.mic, true);
        node.assert.strictEqual(
          await domain.call.host(ada, {
            call: id,
            action: 'lowerHand',
            target: 'h-bob:1',
          }),
          true,
        );
        node.assert.strictEqual(guest.hand, 0);
        await domain.call.host(ada, {
          call: id,
          action: 'promote',
          target: 'h-bob:1',
        });
        const promoted = row(last(bob, 'call/state').data, 'h-bob:1');
        node.assert.strictEqual(promoted.admin, true);
        await domain.call.host(ada, {
          call: id,
          action: 'demote',
          target: 'h-bob:1',
        });
        node.assert.strictEqual(
          row(last(bob, 'call/state').data, 'h-bob:1').admin,
          false,
        );
        node.assert.strictEqual(
          await domain.call.host(ada, {
            call: id,
            action: 'remove',
            target: 'h-bob:1',
          }),
          true,
        );
        node.assert.deepStrictEqual(last(bob, 'call/removed').data, {
          call: id,
          endpoint: 'h-bob:1',
          by: 'h-ada',
        });
        node.assert.strictEqual(
          domain.call.calls.get(id).participants.has('h-bob:1'),
          false,
        );
        await domain.call.host(ada, { call: id, action: 'lock' });
        isCode(await enter(cam, id, 'h-cam:1'), 'call/locked');
        node.assert.strictEqual(domain.call.calls.get(id).lobby.size, 0);
        await domain.call.host(ada, { call: id, action: 'unlock' });
        isCode(
          await domain.call.host(ada, {
            call: id,
            action: 'policy',
            value: 'nope',
          }),
          'call/bad-action',
        );
        await domain.call.host(ada, {
          call: id,
          action: 'policy',
          value: 'link',
        });
        node.assert.strictEqual(
          (await enter(cam, id, 'h-cam:1')).status,
          'lobby',
        );
        await domain.call.host(ada, {
          call: id,
          action: 'policy',
          value: 'open',
        });
        node.assert.strictEqual(
          (await enter(cam, id, 'h-cam:1')).status,
          'joined',
        );
        isCode(
          await domain.call.host(ada, {
            call: id,
            action: 'spotlight',
            value: 'missing',
          }),
          'call/bad-action',
        );
        await domain.call.host(ada, {
          call: id,
          action: 'spotlight',
          value: 'h-cam:1',
        });
        const spotlight = last(ada, 'call/state').data.spotlight;
        node.assert.strictEqual(spotlight, 'h-cam:1');
        await domain.call.host(ada, {
          call: id,
          action: 'spotlight',
          value: '',
        });
        node.assert.strictEqual(last(ada, 'call/state').data.spotlight, '');
        isCode(
          await domain.call.host(ada, { call: id, action: 'dance' }),
          'call/bad-action',
        );
        const rotated = await domain.call.link(ada, {
          call: id,
          rotate: true,
        });
        node.assert.notStrictEqual(rotated.token, opened.token);
        isCode(await domain.call.link(bob, { call: id }), 'call/admin-only');
        await domain.call.host(ada, {
          call: id,
          action: 'policy',
          value: 'link',
        });
        node.assert.strictEqual(
          (await enter(zoe, id, 'h-zoe:1', { token: opened.token })).status,
          'lobby',
        );
        node.assert.strictEqual(
          (await enter(zoe, id, 'h-zoe:2', { token: rotated.token })).status,
          'joined',
        );
      } finally {
        await done(clients);
      }
    });

    await t.test('Hands are raised, ordered, and lowered', async () => {
      const clients = [];
      try {
        const ada = person(clients, 'r-ada');
        const bob = person(clients, 'r-bob');
        const cam = person(clients, 'r-cam');
        const opened = await begin(ada, 'hands', 'r-ada:1', {
          policy: 'open',
        });
        const id = opened.state.call;
        await enter(bob, id, 'r-bob:1');
        await enter(cam, id, 'r-cam:1');
        const raise = (client, endpoint, hand) =>
          domain.call.update(client, { call: id, endpoint, hand });
        const hands = () => {
          const state = last(ada, 'call/state').data;
          const raised = state.participants.filter((item) => item.hand > 0);
          raised.sort((a, b) => a.hand - b.hand);
          return raised.map((item) => item.endpoint);
        };
        node.assert.strictEqual(await raise(cam, 'r-cam:1', true), true);
        await wait(5);
        await raise(bob, 'r-bob:1', true);
        await wait(5);
        await raise(ada, 'r-ada:1', true);
        node.assert.deepStrictEqual(hands(), ['r-cam:1', 'r-bob:1', 'r-ada:1']);
        const stored = domain.call.calls.get(id).participants.get('r-cam:1');
        const first = stored.hand;
        await wait(5);
        await raise(cam, 'r-cam:1', true);
        node.assert.strictEqual(stored.hand, first);
        node.assert.strictEqual(await raise(bob, 'r-bob:1', false), true);
        node.assert.deepStrictEqual(hands(), ['r-cam:1', 'r-ada:1']);
        isCode(
          await domain.call.host(bob, {
            call: id,
            action: 'lowerHand',
            target: 'r-cam:1',
          }),
          'call/admin-only',
        );
        node.assert.ok(stored.hand > 0);
        isCode(await raise(bob, 'r-cam:1', false), 'call/forbidden');
        node.assert.ok(stored.hand > 0);
        await domain.call.host(ada, {
          call: id,
          action: 'lowerHand',
          target: 'r-cam:1',
        });
        node.assert.strictEqual(stored.hand, 0);
        node.assert.deepStrictEqual(hands(), ['r-ada:1']);
        await raise(cam, 'r-cam:1', true);
        await domain.call.host(ada, { call: id, action: 'lowerHands' });
        node.assert.deepStrictEqual(hands(), []);
        const seen = last(cam, 'call/state').data;
        node.assert.strictEqual(row(seen, 'r-cam:1').hand, 0);
      } finally {
        await done(clients);
      }
    });

    await t.test('Co-host can act and cannot demote the host', async () => {
      const clients = [];
      let restore = null;
      try {
        const ada = person(clients, 'c-ada');
        const bob = person(clients, 'c-bob');
        const cam = person(clients, 'c-cam');
        const zoe = person(clients, 'c-zoe');
        const owner = person(clients, 'c-own');
        const gus = person(clients, 'c-gus');
        restore = await ownedBy('c-own', 'roles');
        const opened = await begin(ada, 'roles', 'c-ada:1', {
          policy: 'open',
        });
        const id = opened.state.call;
        await enter(bob, id, 'c-bob:1');
        await enter(cam, id, 'c-cam:1');
        await enter(zoe, id, 'c-zoe:1');
        await enter(owner, id, 'c-own:1');
        isCode(
          await domain.call.host(bob, {
            call: id,
            action: 'mute',
            target: 'c-cam:1',
          }),
          'call/admin-only',
        );
        await domain.call.host(ada, {
          call: id,
          action: 'promote',
          target: 'c-bob:1',
        });
        node.assert.strictEqual(
          await domain.call.host(bob, {
            call: id,
            action: 'mute',
            target: 'c-cam:1',
          }),
          true,
        );
        node.assert.strictEqual(last(cam, 'call/request').data.by, 'c-bob');
        isCode(
          await domain.call.host(bob, {
            call: id,
            action: 'demote',
            target: 'c-ada:1',
          }),
          'call/bad-action',
        );
        node.assert.strictEqual(domain.call.calls.get(id).host, 'c-ada');
        const hostRow = row(last(ada, 'call/state').data, 'c-ada:1');
        node.assert.strictEqual(hostRow.admin, true);
        await domain.call.host(ada, {
          call: id,
          action: 'promote',
          target: 'c-cam:1',
        });
        await domain.call.host(bob, {
          call: id,
          action: 'demote',
          target: 'c-cam:1',
        });
        const demoted = row(last(cam, 'call/state').data, 'c-cam:1');
        node.assert.strictEqual(demoted.admin, false);
        const guest = domain.call.calls.get(id).participants.get('c-cam:1');
        guest.mic = true;
        await domain.call.host(bob, {
          call: id,
          action: 'unmute',
          target: 'c-cam:1',
        });
        node.assert.strictEqual(guest.mic, true);
        const asked = last(cam, 'call/request').data.action;
        node.assert.strictEqual(asked, 'unmute');
        ada.events.length = 0;
        bob.events.length = 0;
        cam.events.length = 0;
        zoe.events.length = 0;
        owner.events.length = 0;
        await domain.call.host(bob, { call: id, action: 'muteAll' });
        node.assert.strictEqual(named(ada, 'call/request').length, 0);
        node.assert.strictEqual(named(bob, 'call/request').length, 0);
        node.assert.strictEqual(named(owner, 'call/request').length, 0);
        node.assert.strictEqual(named(cam, 'call/request').length, 1);
        node.assert.strictEqual(named(zoe, 'call/request').length, 1);
        node.assert.strictEqual(last(cam, 'call/request').data.action, 'mute');
        await domain.call.host(ada, {
          call: id,
          action: 'policy',
          value: 'approval',
        });
        const waiting = await enter(gus, id, 'c-gus:1');
        node.assert.strictEqual(waiting.status, 'lobby');
        await domain.call.admit(bob, { call: id, endpoint: 'c-gus:1' });
        const joined = domain.call.calls.get(id).participants.has('c-gus:1');
        node.assert.strictEqual(joined, true);
      } finally {
        if (restore) await restore();
        await done(clients);
      }
    });

    await t.test(
      'Only the calling guest endpoint joins and signals',
      async () => {
        const pair = await guestPair(domain, '10.0.72');
        const { client, chat, endpoint, locals, entry } = pair;
        const [one, two] = locals;
        const calls = domain.call;
        const denied = (value) => isCode(value, 'guest/unavailable');
        const { strictEqual: equal } = node.assert;
        const start = () => calls.open(client, { chat, endpoint });
        try {
          denied(await calls.open(client, { chat, endpoint: one.endpoint }));
          denied(await calls.open(client, { chat: 'direct:other', endpoint }));
          const opened = await start();
          equal(Object.keys(opened).join(), 'state');
          const { call } = opened.state;
          const own = { call, endpoint };
          const other = pair.connect();
          for (const method of ['join', 'ping', 'update', 'leave', 'end']) {
            denied(await calls[method](other, own));
            denied(await calls[method](client, { ...own, call: 'other' }));
          }
          denied(
            await calls.join(client, { ...own, endpoint: `${endpoint}2` }),
          );
          denied(await calls.join(client, { ...own, handoff: 'token' }));
          denied(await calls.join(client, { ...own, resume: true }));
          isCode(await start(), 'call/exists');
          equal((await calls.join(client, own)).status, 'joined');
          equal(await calls.ping(client, own), true);
          equal(await calls.update(client, { ...own, mic: true }), true);
          equal(named(client, 'call/active').length, 0);
          equal(named(client, 'call/ring').length, 0);
          for (const local of locals) {
            equal(last(local.client, 'call/ring').data.call, call);
          }
          const signal = (sender, source, target) =>
            calls.signal(sender, {
              call,
              from: source,
              to: target,
              message: { source, target },
            });
          denied(await signal(client, endpoint, endpoint));
          denied(await signal(client, endpoint, one.endpoint));
          equal((await enter(one.client, call, one.endpoint)).status, 'joined');
          isCode(
            await enter(two.client, call, two.endpoint),
            'call/already-joined',
          );
          equal(last(two.client, 'call/ringing').data.state, 'accepted');
          equal(last(client, 'call/ringing').data.state, 'accepted');
          denied(await calls.end(client, { call, endpoint: one.endpoint }));
          equal(await signal(client, endpoint, one.endpoint), true);
          equal(await signal(one.client, one.endpoint, endpoint), true);
          denied(await signal(other, endpoint, one.endpoint));
          denied(await signal(client, two.endpoint, one.endpoint));
          denied(await signal(client, endpoint, two.endpoint));
          equal(named(client, 'call/signal').length, 1);
          equal(named(other, 'call/signal').length, 0);
          isCode(
            calls.handoff(one.client, { call, endpoint: one.endpoint }),
            'call/forbidden',
          );
          entry.blocked = true;
          const live = await calls.active(one.client, { call });
          equal(live.length, 0);
          denied(await calls.update(client, own));
          equal(calls.calls.has(call), false);
          equal(last(one.client, 'call/ended').data.call, call);
          equal(named(client, 'call/ended').length, 0);
        } finally {
          pair.close();
        }
      },
    );

    await t.test(
      'A guest call stops on either departure, decline or timeout',
      async () => {
        const pair = await guestPair(domain, '10.0.73');
        const restore = patch({ ringMs: 40 });
        const { client, chat, endpoint, locals } = pair;
        const [one] = locals;
        const calls = domain.call;
        const { strictEqual: equal } = node.assert;
        try {
          for (const action of [
            'end',
            'leave',
            'declined',
            'missed',
            'silent',
            'drop',
          ]) {
            const { state } = await calls.open(client, { chat, endpoint });
            const { call } = state;
            if (action === 'declined') {
              await calls.decline(one.client, { call });
            } else if (action === 'missed') {
              await wait(150);
            } else if (action === 'silent' || action === 'drop') {
              await enter(one.client, call, one.endpoint);
              if (action === 'drop') {
                await calls.drop(one.client);
              } else {
                calls.calls.get(call).participants.get(endpoint).seen = 0;
                await calls.sweep();
              }
            } else {
              equal(await calls[action](client, { call, endpoint }), true);
            }
            equal(calls.calls.has(call), false);
            if (['declined', 'missed'].includes(action)) {
              equal(last(client, 'call/ringing').data.state, action);
            }
          }
        } finally {
          restore();
          pair.close();
        }
      },
    );

    await t.test('Losing access during leave or end', async () => {
      const pair = await guestPair(domain, '10.0.75');
      const { chat, endpoint, entry } = pair;
      try {
        for (const method of ['leave', 'end']) {
          const client = pair.connect();
          entry.blocked = false;
          const { state } = await domain.call.open(client, { chat, endpoint });
          const args = { call: state.call, endpoint };
          const leaving = domain.call[method](client, args);
          entry.blocked = true;
          isCode(await leaving, 'guest/unavailable');
        }
      } finally {
        pair.close();
      }
    });

    await t.test(
      'Removal during a guest update stops publication',
      async () => {
        const pair = await guestPair(domain, '10.0.74');
        const { client, chat, endpoint, entry } = pair;
        const calls = domain.call;
        try {
          const { state } = await calls.open(client, { chat, endpoint });
          const { call } = state;
          const before = named(client, 'call/state').length;
          const update = calls.update(client, { call, endpoint, mic: true });
          entry.removed = true;
          isCode(await update, 'guest/unavailable');
          node.assert.strictEqual(named(client, 'call/state').length, before);
          node.assert.strictEqual(calls.calls.has(call), false);
          node.assert.strictEqual(calls.endpoints.has(endpoint), false);
        } finally {
          pair.close();
        }
      },
    );

    await t.test('A member removed during a join stays out', async () => {
      const names = ['owner', 'host', 'gone', 'left'];
      const users = {};
      const clients = {};
      for (const name of names) {
        users[name] = await kit.user(`call-removed-${name}`);
        clients[name] = await kit.login(users[name], 'a');
      }
      const at = (name) => point(users[name], 'a');
      const add = ['host', 'gone', 'left'].map((name) => [
        users[name],
        'member',
      ]);
      const made = await kit.found(users.owner, 'a', { mode: 'closed', add });
      const { scope } = made;
      const append = async (text) => {
        const ops = [text];
        const stored = await domain.chats.append(clients.owner, {
          chat: scope,
          ops,
        });
        node.assert.strictEqual(stored.results[0].status, 'stored');
      };
      await append(made.text);
      const { chats } = domain;
      const { memberOf } = chats;
      const gone = users.gone.userId;
      let calls = 0;
      let release = null;
      const reached = new Promise((resolve) => {
        chats.memberOf = async (...args) => {
          if (args[1] === gone && ++calls === 2) {
            const gate = new Promise((done) => {
              release = done;
            });
            resolve();
            await gate;
          }
          return memberOf.apply(chats, args);
        };
      });
      try {
        const opened = await begin(clients.host, scope, at('host'), {
          policy: 'open',
        });
        const id = opened.state.call;
        const state = domain.call.calls.get(id);
        const joining = enter(clients.gone, id, at('gone'));
        await reached;
        const { roster: prior } = await chats.groupOf(scope);
        const body = { prior, add: [], remove: [gone] };
        const fields = { scope, type: 'members', body };
        await append(await kit.write(users.owner, 'a', fields));
        release();
        isCode(await joining, 'call/not-found');
        node.assert.strictEqual(state.participants.has(at('gone')), false);
        chats.memberOf = memberOf;
        const joined = await enter(clients.left, id, at('left'));
        node.assert.strictEqual(joined.status, 'joined');
        await db.globalstorage.products.drop(
          'chat-member',
          scope,
          users.left.userId,
        );
        const ping = { call: id, endpoint: at('left') };
        isCode(await domain.call.ping(clients.left, ping), 'call/not-joined');
        node.assert.strictEqual(state.participants.has(at('left')), false);
        node.assert.strictEqual(
          last(clients.left, 'call/removed').data.endpoint,
          at('left'),
        );
      } finally {
        chats.memberOf = memberOf;
        release?.();
        await done(Object.values(clients));
      }
    });

    fakes.restore();
  },
});
