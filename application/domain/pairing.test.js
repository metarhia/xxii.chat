({
  name: 'Pairing test',
  options: {},

  async run(t) {
    const ORIGIN = 'https://chat.example';
    const open = node.module.createRequire(`${process.cwd()}/`);
    const build = open('./test/fixtures/multi-device/account-build.js');
    const lib = await build.load();
    const protocol = open('./application/static/auth.js');
    const session = open('./test/fixtures/multi-device/session-client.js');
    const w = await build.createUser(lib, 'pairing');
    const b = await w.add('b');
    const descriptor = await session.descriptorOf(b);
    const logins = session.createLogin({
      domain,
      protocol,
      origin: ORIGIN,
      network: '10.0.7',
      isRefused: (value) => value instanceof DomainError,
    });
    await logins.accept(w);

    const createClient = (source = '10.0.0.1') => {
      const seen = [];
      const listeners = [];
      const on = (name, listener) => listeners.push(listener);
      const emit = (name, data) => seen.push({ name, data });
      const close = () => {
        for (const listener of listeners) listener();
      };
      const bound = { ...session.SESSION, ...session.createSession() };
      return { events: seen, source, on, emit, close, ...bound };
    };

    const isCode = (error, code) => {
      node.assert.ok(error instanceof DomainError);
      node.assert.strictEqual(error.code, code);
    };

    const { patch } = session;
    const wait = metarhia.metautil.delay;

    const login = async (client) => {
      const issued = await domain.auth.challenge(client, {
        protocol: 1,
        suite: 'xxii-md-v1',
        origin: ORIGIN,
      });
      const keys = { deviceId: b.deviceId, ...b.keys };
      const channel = await session.channelOf(
        protocol,
        client,
        issued.challenge,
      );
      const given = await protocol.answerChallenge({
        challenge: issued.challenge,
        channel,
        keys,
        descriptor,
        userId: w.userId,
        events: w.texts(),
      });
      const principal = await domain.auth.authenticate(client, {
        response: given.text,
      });
      node.assert.ok(!(principal instanceof DomainError));
      return principal;
    };

    let counter = 0;
    const idOf = () => {
      counter++;
      const bytes = new Uint8Array(16);
      new DataView(bytes.buffer).setUint32(0, counter);
      bytes[15] = 1;
      return lib.canonical.b64u(bytes);
    };

    const clean = (clients) => {
      for (const client of clients) client.close();
      node.assert.strictEqual(domain.pairing.sessions.size, 0);
      node.assert.strictEqual(domain.pairing.codes.size, 0);
      domain.pairing.sources.clear();
    };

    const names = (client) => client.events.map(({ name }) => name);

    const section = (name, run) => t.test(name, run);

    await section(
      'Only an authenticated device creates a session',
      async () => {
        const anonymous = createClient();
        const id = idOf();
        isCode(
          await domain.pairing.create(anonymous, { id, method: 'qr' }),
          'auth/required',
        );
        const owner = createClient();
        await login(owner);
        isCode(
          await domain.pairing.create(owner, { id: 'short', method: 'qr' }),
          'pairing/invalid',
        );
        isCode(
          await domain.pairing.create(owner, { id, method: 'pin' }),
          'pairing/invalid',
        );
        isCode(
          await domain.pairing.create(owner, { id, method: 'qr', ttl: 5 }),
          'pairing/ttl',
        );
        isCode(
          await domain.pairing.create(owner, {
            id,
            method: 'qr',
            ttl: 99 * 60 * 1000,
          }),
          'pairing/ttl',
        );
        const made = await domain.pairing.create(owner, { id, method: 'qr' });
        node.assert.strictEqual(made.code, null);
        node.assert.strictEqual(made.ttl, config.pairing.ttl);
        isCode(
          await domain.pairing.create(owner, { id, method: 'qr' }),
          'pairing/exists',
        );
        clean([anonymous, owner]);
      },
    );

    await section('The server relays opaque bounded messages', async () => {
      const owner = createClient();
      const guest = createClient('10.0.0.2');
      const third = createClient('10.0.0.3');
      await login(owner);
      const id = idOf();
      await domain.pairing.create(owner, { id, method: 'qr' });
      isCode(
        await domain.pairing.exchange(owner, { id, seq: 1, text: 'x' }),
        'pairing/no-peer',
      );
      const joined = await domain.pairing.join(guest, { id });
      node.assert.strictEqual(joined.id, id);
      node.assert.deepStrictEqual(names(owner), ['pairing/joined']);
      const opaque = '{"not":"inspected"} \u0000 😀 ';
      const sent = await domain.pairing.exchange(guest, {
        id,
        seq: 1,
        text: opaque,
      });
      node.assert.strictEqual(sent.seq, 1);
      const got = owner.events.at(-1);
      node.assert.strictEqual(got.name, 'pairing/message');
      node.assert.deepStrictEqual(got.data, { id, seq: 1, text: opaque });
      node.assert.strictEqual(third.events.length, 0);
      isCode(
        await domain.pairing.exchange(guest, { id, seq: 1, text: 'again' }),
        'pairing/sequence',
      );
      isCode(
        await domain.pairing.exchange(guest, { id, seq: 3, text: 'gap' }),
        'pairing/sequence',
      );
      isCode(
        await domain.pairing.exchange(guest, { id, seq: 2, text: '' }),
        'pairing/size',
      );
      const big = 'x'.repeat(config.pairing.message + 1);
      isCode(
        await domain.pairing.exchange(guest, { id, seq: 2, text: big }),
        'pairing/size',
      );
      isCode(
        await domain.pairing.exchange(guest, { id, seq: 2, text: 7 }),
        'pairing/size',
      );
      await domain.pairing.exchange(owner, { id, seq: 1, text: 'back' });
      node.assert.strictEqual(guest.events.at(-1).data.text, 'back');
      isCode(
        await domain.pairing.exchange(third, { id, seq: 1, text: 'x' }),
        'pairing/unavailable',
      );
      isCode(
        await domain.pairing.exchange(third, { id: idOf(), seq: 1, text: 'x' }),
        'pairing/unavailable',
      );
      const status = await domain.pairing.status(owner, { id });
      node.assert.strictEqual(status.state, 'joined');
      node.assert.strictEqual(status.messages, 2);
      isCode(await domain.pairing.status(third, { id }), 'pairing/unavailable');
      clean([owner, guest, third]);
    });

    await section('Message and byte budgets close the session', async () => {
      const owner = createClient();
      const guest = createClient('10.0.0.2');
      await login(owner);
      const id = idOf();
      await domain.pairing.create(owner, { id, method: 'link' });
      await domain.pairing.join(guest, { id });
      const restoreBudget = patch(config.pairing, { messages: 2 });
      await domain.pairing.exchange(guest, { id, seq: 1, text: 'a' });
      await domain.pairing.exchange(guest, { id, seq: 2, text: 'b' });
      isCode(
        await domain.pairing.exchange(guest, { id, seq: 3, text: 'c' }),
        'pairing/limit',
      );
      restoreBudget();
      node.assert.strictEqual(owner.events.at(-1).name, 'pairing/closed');
      node.assert.strictEqual(owner.events.at(-1).data.reason, 'limit');
      clean([owner, guest]);
    });

    await section(
      'Codes are short lived locators without enumeration',
      async () => {
        const owner = createClient();
        const guest = createClient('10.0.0.2');
        await login(owner);
        const id = idOf();
        const made = await domain.pairing.create(owner, { id, method: 'code' });
        node.assert.match(made.code, /^\d{8}$/);
        const wrong = made.code === '00000000' ? '00000001' : '00000000';
        const unknown = await domain.pairing.join(guest, { code: wrong });
        isCode(unknown, 'pairing/unavailable');
        isCode(
          await domain.pairing.join(guest, { code: 'abc' }),
          'pairing/unavailable',
        );
        isCode(await domain.pairing.join(guest, {}), 'pairing/unavailable');
        isCode(
          await domain.pairing.join(guest, { code: made.code, id }),
          'pairing/unavailable',
        );
        const joined = await domain.pairing.join(guest, { code: made.code });
        node.assert.strictEqual(joined.id, id);
        node.assert.strictEqual(joined.method, 'code');
        const other = createClient('10.0.0.3');
        const taken = await domain.pairing.join(other, { code: made.code });
        node.assert.strictEqual(taken.code, unknown.code);
        node.assert.strictEqual(taken.message, unknown.message);
        clean([owner, guest, other]);
      },
    );

    await section('Expired codes look like unknown codes', async () => {
      const owner = createClient();
      const guest = createClient('10.0.0.2');
      await login(owner);
      const restoreTtl = patch(config.pairing, { minTtl: 10 });
      const id = idOf();
      const made = await domain.pairing.create(owner, {
        id,
        method: 'code',
        ttl: 30,
      });
      restoreTtl();
      await wait(60);
      const late = await domain.pairing.join(guest, { code: made.code });
      const never = await domain.pairing.join(guest, { code: '12345678' });
      node.assert.strictEqual(late.code, never.code);
      node.assert.strictEqual(late.message, never.message);
      node.assert.strictEqual(domain.pairing.sessions.size, 0);
      node.assert.strictEqual(domain.pairing.codes.size, 0);
      node.assert.strictEqual(owner.events.at(-1).data.reason, 'expired');
      isCode(
        await domain.pairing.exchange(owner, { id, seq: 1, text: 'x' }),
        'pairing/unavailable',
      );
      clean([owner, guest]);
    });

    await section('Guessing is limited per connection and source', async () => {
      const guest = createClient('10.0.0.2');
      for (let i = 0; i < config.pairing.failures; i++) {
        isCode(
          await domain.pairing.join(guest, { code: `${10000000 + i}` }),
          'pairing/unavailable',
        );
      }
      isCode(
        await domain.pairing.join(guest, { code: '22222222' }),
        'pairing/limit',
      );
      const crowd = createClient('10.0.0.9');
      const restoreLimit = patch(config.pairing, { perSource: 3 });
      for (let i = 0; i < 3; i++) {
        await domain.pairing.join(crowd, { code: `${30000000 + i}` });
      }
      const fresh = createClient('10.0.0.9');
      isCode(
        await domain.pairing.join(fresh, { code: '33333333' }),
        'pairing/limit',
      );
      const network = [1, 2, 3, 4].map((n) => `2001:db8:0:1::${n}`);
      const codes = [];
      for (const source of network.concat('2001:db8:0:2::1')) {
        const client = createClient(source);
        const reply = await domain.pairing.join(client, { code: '33333333' });
        codes.push(reply.code);
      }
      const open = Array(3).fill('pairing/unavailable');
      const expected = [...open, 'pairing/limit', 'pairing/unavailable'];
      node.assert.deepStrictEqual(codes, expected);
      restoreLimit();
      const elsewhere = createClient('10.0.0.10');
      isCode(
        await domain.pairing.join(elsewhere, { code: '33333333' }),
        'pairing/unavailable',
      );
      clean([guest, crowd, fresh, elsewhere]);
    });

    await section(
      'One joiner per invitation and attempts burn it',
      async () => {
        const owner = createClient();
        const first = createClient('10.0.0.2');
        await login(owner);
        const id = idOf();
        await domain.pairing.create(owner, { id, method: 'qr' });
        await domain.pairing.join(first, { id });
        const rivals = [];
        for (let i = 0; i < config.pairing.joins; i++) {
          const rival = createClient(`10.0.1.${i}`);
          rivals.push(rival);
          isCode(
            await domain.pairing.join(rival, { id }),
            'pairing/unavailable',
          );
        }
        node.assert.strictEqual(domain.pairing.sessions.size, 0);
        node.assert.strictEqual(owner.events.at(-1).data.reason, 'limit');
        node.assert.strictEqual(first.events.at(-1).data.reason, 'limit');
        isCode(
          await domain.pairing.join(createClient(), { id }),
          'pairing/unavailable',
        );
        clean([owner, first, ...rivals]);
      },
    );

    await section('Session quotas bound memory', async () => {
      const owner = createClient();
      await login(owner);
      await domain.pairing.create(owner, { id: idOf(), method: 'qr' });
      await domain.pairing.create(owner, { id: idOf(), method: 'qr' });
      isCode(
        await domain.pairing.create(owner, { id: idOf(), method: 'qr' }),
        'pairing/limit',
      );
      const restoreUser = patch(config.pairing, {
        perConnection: 9,
        perUser: 2,
      });
      isCode(
        await domain.pairing.create(owner, { id: idOf(), method: 'qr' }),
        'pairing/limit',
      );
      restoreUser();
      const restoreAll = patch(config.pairing, {
        perConnection: 9,
        sessions: 2,
      });
      isCode(
        await domain.pairing.create(owner, { id: idOf(), method: 'qr' }),
        'pairing/limit',
      );
      restoreAll();
      clean([owner]);
    });

    await section(
      'Disconnects clean up and notify the other side',
      async () => {
        const owner = createClient();
        const guest = createClient('10.0.0.2');
        await login(owner);
        const id = idOf();
        await domain.pairing.create(owner, { id, method: 'code' });
        await domain.pairing.join(guest, { id });
        guest.close();
        node.assert.strictEqual(domain.pairing.sessions.size, 0);
        node.assert.strictEqual(domain.pairing.codes.size, 0);
        const closed = owner.events.at(-1);
        node.assert.strictEqual(closed.name, 'pairing/closed');
        node.assert.strictEqual(closed.data.reason, 'disconnected');
        const second = idOf();
        await domain.pairing.create(owner, { id: second, method: 'qr' });
        owner.close();
        node.assert.strictEqual(domain.pairing.sessions.size, 0);
        node.assert.strictEqual(domain.pairing.states.has(owner), false);
        clean([guest]);
      },
    );

    await section('Only the inviting device commits the session', async () => {
      const owner = createClient();
      const guest = createClient('10.0.0.2');
      const twin = createClient('10.0.0.4');
      await login(owner);
      await login(twin);
      const id = idOf();
      const made = await domain.pairing.create(owner, { id, method: 'code' });
      await domain.pairing.join(guest, { id });
      isCode(await domain.pairing.confirm(guest, { id }), 'auth/required');
      isCode(await domain.pairing.confirm(twin, { id }), 'pairing/unavailable');
      const restoreGrace = patch(config.pairing, { grace: 40 });
      const done = await domain.pairing.confirm(owner, { id });
      restoreGrace();
      node.assert.ok(done.ttl <= 40);
      const status = await domain.pairing.status(guest, { id });
      node.assert.strictEqual(status.state, 'committed');
      node.assert.strictEqual(domain.pairing.codes.has(made.code), false);
      await domain.pairing.exchange(owner, { id, seq: 1, text: 'result' });
      node.assert.strictEqual(guest.events.at(-1).data.text, 'result');
      await wait(70);
      isCode(await domain.pairing.status(owner, { id }), 'pairing/unavailable');
      clean([owner, guest, twin]);
    });

    await section('Cancel ends the session for both sides', async () => {
      const owner = createClient();
      const guest = createClient('10.0.0.2');
      const third = createClient('10.0.0.3');
      await login(owner);
      const id = idOf();
      await domain.pairing.create(owner, { id, method: 'qr' });
      await domain.pairing.join(guest, { id });
      isCode(await domain.pairing.cancel(third, { id }), 'pairing/unavailable');
      const done = await domain.pairing.cancel(guest, { id });
      node.assert.strictEqual(done.id, id);
      node.assert.strictEqual(owner.events.at(-1).data.reason, 'cancelled');
      node.assert.strictEqual(
        guest.events.some(({ name }) => name === 'pairing/closed'),
        false,
      );
      isCode(await domain.pairing.cancel(owner, { id }), 'pairing/unavailable');
      clean([owner, guest, third]);
    });

    await section('A revoked creator ends its pairing at once', async () => {
      const owner = createClient();
      const guest = createClient('10.0.0.2');
      await login(owner);
      const id = idOf();
      await domain.pairing.create(owner, { id, method: 'qr' });
      await domain.pairing.join(guest, { id });
      domain.auth.close(owner, 'revoked');
      node.assert.strictEqual(domain.pairing.sessions.size, 0);
      isCode(
        await domain.pairing.exchange(owner, { id, seq: 1, text: 'x' }),
        'pairing/unavailable',
      );
      isCode(
        await domain.pairing.exchange(guest, { id, seq: 1, text: 'x' }),
        'pairing/unavailable',
      );
      clean([owner, guest]);
    });
  },
});
