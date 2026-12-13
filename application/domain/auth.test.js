({
  name: 'Auth test',
  options: {},

  async run(t) {
    const ORIGIN = 'https://chat.example';
    const root = process.cwd();
    const open = (file) => {
      const path = node.path.join(root, file);
      return node.module.createRequire(path)(path);
    };
    const build = open('test/fixtures/multi-device/membership-build.js');
    const lib = await build.addStore(await build.load());
    const protocol = open('application/static/auth.js');
    const session = open('test/fixtures/multi-device/session-client.js');
    const chain = await build.chain(lib);
    const { w, events } = chain;
    const { a, b, c } = w.devices;

    const createClient = (source = '10.0.0.1') => {
      const seen = [];
      const listeners = [];
      const on = (name, listener) => listeners.push(listener);
      const emit = (name, data) => seen.push({ name, data });
      const close = () => {
        for (const listener of listeners) listener();
      };
      const bound = session.createSession();
      return { events: seen, source, on, emit, close, ...bound };
    };

    const storeOf = async (count) => {
      const backend = lib.store.createMemoryBackend();
      await lib.store.initStore({ backend, genesis: w.genesis.text });
      const store = await lib.store.openStore({ backend });
      for (const text of events.slice(0, count)) await store.submit(text);
      return store;
    };

    const isCode = (error, code) => {
      node.assert.ok(error instanceof DomainError);
      node.assert.strictEqual(error.code, code);
    };

    const patch = (values) => {
      const previous = {};
      for (const key in values) {
        const target = config.auth;
        previous[key] = target[key];
        target[key] = values[key];
      }
      return () => {
        for (const key in previous) {
          const target = config.auth;
          target[key] = previous[key];
        }
      };
    };

    const wait = (ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      });

    const challenge = (client, extra = {}) =>
      domain.auth.challenge(client, {
        protocol: 1,
        suite: 'xxii-md-v1',
        origin: ORIGIN,
        ...extra,
      });

    const answerOf = async (client, issued, device, store, extra = {}) => {
      const keys = { deviceId: device.deviceId, ...device.keys };
      const { challenge } = issued;
      const channel = await session.channelOf(protocol, client, challenge);
      return protocol.answerChallenge({
        challenge,
        keys,
        descriptor: device.record,
        genesis: w.genesis.text,
        store,
        channel,
        ...extra,
      });
    };

    const login = async (client, device, store) => {
      const issued = await challenge(client);
      if (issued instanceof DomainError) return issued;
      const given = await answerOf(client, issued, device, store);
      return domain.auth.authenticate(client, { response: given.text });
    };

    const forget = () => {
      const { cache } = domain.auth.shared();
      cache.forget(w.genesis.userId);
    };

    const finish = (clients) => {
      for (const client of clients) client.close();
      forget();
      node.assert.strictEqual(domain.auth.total, 0);
      node.assert.strictEqual(domain.auth.sessions.size, 0);
      node.assert.strictEqual(domain.auth.table?.size() ?? 0, 0);
    };

    const section = (name, run) =>
      t.test(name, async () => {
        forget();
        await run();
      });

    const full = await storeOf(events.length);
    const early = await storeOf(2);

    await section('Anonymous connections have no principal', async () => {
      const client = createClient();
      node.assert.strictEqual(domain.auth.principal(client), null);
      node.assert.strictEqual(domain.auth.principal({ client }), null);
      isCode(await domain.auth.require(client, 'relay'), 'auth/required');
      node.assert.deepStrictEqual(
        JSON.stringify(domain.auth.session(client)),
        JSON.stringify({ authenticated: false }),
      );
      const forged = { userId: w.genesis.userId, deviceId: b.deviceId };
      node.assert.strictEqual(
        domain.auth.principal({ client, ...forged }),
        null,
      );
      isCode(
        await domain.auth.authenticate(client, { response: 'nope' }),
        'auth/invalid',
      );
      isCode(
        await domain.auth.authenticate(client, { response: 7 }),
        'auth/size',
      );
      isCode(await domain.auth.authenticate(client, {}), 'auth/size');
      finish([client]);
    });

    await section(
      'A device authenticates and binds to its connection',
      async () => {
        const client = createClient();
        const other = createClient();
        const principal = await login(client, b, full);
        node.assert.ok(!(principal instanceof DomainError));
        node.assert.strictEqual(principal.userId, w.genesis.userId);
        node.assert.strictEqual(principal.deviceId, b.deviceId);
        node.assert.strictEqual(principal.admin, true);
        const bound = domain.auth.principal({ client });
        node.assert.strictEqual(bound.deviceId, b.deviceId);
        node.assert.strictEqual(bound.sessionId, principal.sessionId);
        node.assert.strictEqual(domain.auth.principal(other), null);
        node.assert.strictEqual(
          domain.auth.session(client).authenticated,
          true,
        );
        const ok = await domain.auth.require(client, 'send-message', {
          class: 'direct',
          conversation: `${w.genesis.userId}_${'f'.repeat(64)}`,
        });
        node.assert.strictEqual(ok.deviceId, b.deviceId);
        isCode(await domain.auth.require(other, 'relay'), 'auth/required');
        finish([client, other]);
      },
    );

    await section('A session cannot move to another connection', async () => {
      const first = createClient();
      const second = createClient();
      const issued = await challenge(first);
      const given = await answerOf(first, issued, b, full);
      isCode(
        await domain.auth.authenticate(second, { response: given.text }),
        'auth/challenge',
      );
      node.assert.strictEqual(domain.auth.principal(second), null);
      const own = await challenge(second);
      const mine = await answerOf(second, own, b, full);
      isCode(
        await domain.auth.authenticate(first, { response: mine.text }),
        'auth/challenge',
      );
      const principal = await domain.auth.authenticate(first, {
        response: given.text,
      });
      node.assert.strictEqual(principal.deviceId, b.deviceId);
      node.assert.strictEqual(domain.auth.principal(second), null);
      const again = await domain.auth.authenticate(second, {
        response: mine.text,
      });
      node.assert.strictEqual(again.deviceId, b.deviceId);
      node.assert.notStrictEqual(
        domain.auth.principal(first).sessionId,
        domain.auth.principal(second).sessionId,
      );
      finish([first, second]);
    });

    await section('Sign-in needs a protected session', async () => {
      const plain = createClient();
      plain.protection.endpoint.state = 'off';
      isCode(await challenge(plain), 'auth/session');
      node.assert.strictEqual(domain.auth.states.has(plain), false);
      node.assert.strictEqual(domain.auth.table?.count(plain) ?? 0, 0);
      const bare = { source: '10.0.0.3', on() {}, emit() {} };
      isCode(await challenge(bare), 'auth/session');
      const unbound = { ...createClient(), exportBinding: undefined };
      const issued = await challenge(unbound);
      const donor = createClient();
      const text = (await answerOf(donor, issued, b, full)).text;
      isCode(
        await domain.auth.authenticate(unbound, { response: text }),
        'auth/session',
      );
      const client = createClient();
      const again = await challenge(client);
      const given = await answerOf(client, again, b, full);
      client.protection.endpoint.state = 'closed';
      isCode(
        await domain.auth.authenticate(client, { response: given.text }),
        'auth/session',
      );
      node.assert.strictEqual(domain.auth.principal(client), null);
      node.assert.strictEqual(domain.auth.states.get(client).failures, 1);
      finish([client, unbound, plain]);
    });

    await section(
      'A response bound to another session is refused',
      async () => {
        const client = createClient();
        const relay = createClient('10.0.0.9');
        const issued = await challenge(client);
        const given = await answerOf(relay, issued, b, full);
        isCode(
          await domain.auth.authenticate(client, { response: given.text }),
          'auth/binding',
        );
        node.assert.strictEqual(domain.auth.principal(client), null);
        node.assert.strictEqual(domain.auth.states.get(client).failures, 1);
        const own = await challenge(client);
        const mine = await answerOf(client, own, b, full);
        const principal = await domain.auth.authenticate(client, {
          response: mine.text,
        });
        node.assert.strictEqual(principal.deviceId, b.deviceId);
        finish([client, relay]);
      },
    );

    await section(
      'Challenges are single use and bound to their audience',
      async () => {
        const client = createClient();
        const issued = await challenge(client);
        const given = await answerOf(client, issued, b, full);
        const first = await domain.auth.authenticate(client, {
          response: given.text,
        });
        node.assert.strictEqual(first.deviceId, b.deviceId);
        isCode(
          await domain.auth.authenticate(client, { response: given.text }),
          'auth/challenge',
        );
        const other = await challenge(client, {
          origin: 'https://other.example',
        });
        const wrong = await protocol.readChallenge(other.challenge);
        node.assert.notStrictEqual(
          wrong.challenge.audience,
          await protocol.originAudience(ORIGIN),
        );
        const expect = { audience: await protocol.originAudience(ORIGIN) };
        const refused = answerOf(client, other, b, full, { expect });
        await node.assert.rejects(refused, { code: 'auth/audience' });
        const restoreOrigins = patch({ origins: [ORIGIN] });
        isCode(
          await challenge(client, { origin: 'https://other.example' }),
          'auth/origin',
        );
        const ok = await challenge(client);
        node.assert.ok(!(ok instanceof DomainError));
        restoreOrigins();
        finish([client]);
      },
    );

    await section('Expired challenges are refused', async () => {
      const client = createClient();
      const restoreTtl = patch({ ttl: 30 });
      const issued = await challenge(client);
      const given = await answerOf(client, issued, b, full);
      await wait(80);
      restoreTtl();
      isCode(
        await domain.auth.authenticate(client, { response: given.text }),
        'auth/expired',
      );
      node.assert.strictEqual(domain.auth.principal(client), null);
      finish([client]);
    });

    await section(
      'Handshake limits hold per connection and globally',
      async () => {
        const client = createClient();
        const restoreLimits = patch({ perConnection: 2 });
        await challenge(client);
        await challenge(client);
        isCode(await challenge(client), 'auth/too-many');
        restoreLimits();
        client.close();
        const next = createClient();
        const restoreAttempts = patch({ attempts: 2 });
        await challenge(next);
        await challenge(next);
        isCode(await challenge(next), 'auth/limit');
        restoreAttempts();
        next.close();
        const crowd = createClient();
        const restoreTotal = patch({ challenges: 1 });
        await challenge(crowd);
        const second = createClient();
        isCode(await challenge(second), 'auth/busy');
        restoreTotal();
        const small = patch({ response: 100 });
        const issued = await challenge(second);
        const given = await answerOf(second, issued, b, full);
        isCode(
          await domain.auth.authenticate(second, { response: given.text }),
          'auth/size',
        );
        small();
        const verifying = patch({ verifying: 0 });
        isCode(
          await domain.auth.authenticate(second, { response: given.text }),
          'auth/busy',
        );
        verifying();
        isCode(
          await challenge(second, { protocol: 2 }),
          'protocol/unsupported',
        );
        isCode(await challenge(second, { suite: 'x' }), 'protocol/unsupported');
        finish([crowd, second]);
      },
    );

    await section(
      'Failed attempts are counted and end in a limit',
      async () => {
        const client = createClient();
        const restoreFailures = patch({ failures: 2 });
        for (let i = 0; i < 2; i++) {
          const issued = await challenge(client);
          const given = await answerOf(client, issued, b, full);
          const forged = given.text.replace('"sig":"', '"sig":"A');
          isCode(
            await domain.auth.authenticate(client, { response: forged }),
            'auth/invalid',
          );
        }
        isCode(await challenge(client), 'auth/limit');
        restoreFailures();
        finish([client]);
      },
    );

    await section(
      'Forged and stale membership do not authenticate',
      async () => {
        const client = createClient();
        const issued = await challenge(client);
        const given = await answerOf(client, issued, b, full);
        const forged = given.text.replace(
          `},"deviceId":"${b.deviceId}"`,
          `},"deviceId":"${a.deviceId}"`,
        );
        node.assert.notStrictEqual(forged, given.text);
        isCode(
          await domain.auth.authenticate(client, { response: forged }),
          'auth/device',
        );
        const solo = await build.deviceOf(lib, 'solo', 'Solo');
        const own = await lib.records.createGenesis({
          device: solo.body,
          signPrivate: solo.keys.signPrivate,
        });
        const backend = lib.store.createMemoryBackend();
        await lib.store.initStore({ backend, genesis: own.text });
        const store = await lib.store.openStore({ backend });
        const second = await challenge(client);
        const keys = { deviceId: solo.deviceId, ...solo.keys };
        const bare = await protocol.answerChallenge({
          challenge: second.challenge,
          keys,
          descriptor: solo.record,
          genesis: own.text,
          store,
          channel: await session.channelOf(protocol, client, second.challenge),
          withProof: false,
        });
        isCode(
          await domain.auth.authenticate(client, { response: bare.text }),
          'auth/unknown-user',
        );
        finish([client]);
      },
    );

    await section('Learning a revoking head closes the session', async () => {
      const keep = createClient();
      const gone = createClient();
      const storage = await login(gone, c, early);
      node.assert.deepStrictEqual(
        JSON.stringify(storage.perms),
        JSON.stringify(['store-ciphertext']),
      );
      const admin = await login(keep, b, full);
      node.assert.strictEqual(admin.admin, true);
      node.assert.strictEqual(domain.auth.principal(gone), null);
      const closed = gone.events.filter((item) => item.name === 'auth/closed');
      node.assert.strictEqual(closed.length, 1);
      node.assert.strictEqual(closed[0].data.reason, 'revoked');
      isCode(await domain.auth.require(gone, 'relay'), 'auth/required');
      const again = await login(gone, c, early);
      isCode(again, 'auth/revoked');
      finish([keep, gone]);
    });

    await section(
      'Learned permission changes update live sessions',
      async () => {
        const mid = await storeOf(3);
        const client = createClient();
        const start = await login(client, c, early);
        node.assert.strictEqual(start.perms.join(), 'store-ciphertext');
        const other = createClient();
        await login(other, a, mid);
        const learned = domain.auth.principal(client);
        node.assert.strictEqual(learned.perms.join(), 'relay');
        isCode(
          await domain.auth.require(client, 'store-ciphertext'),
          'auth/denied',
        );
        const ok = await domain.auth.require(client, 'relay');
        node.assert.strictEqual(ok.deviceId, c.deviceId);
        const keep = createClient();
        await login(keep, b, full);
        node.assert.strictEqual(domain.auth.principal(client), null);
        finish([client, other, keep]);
      },
    );

    await section(
      'Permissions are enforced from the current membership',
      async () => {
        const client = createClient();
        const mid = await storeOf(3);
        await login(client, a, mid);
        const mine = `${w.genesis.userId}`;
        const personal = { class: 'personal', userId: mine };
        const foreign = { class: 'personal', userId: 'e'.repeat(64) };
        const allowed = await domain.auth.require(
          client,
          'read-personal',
          personal,
        );
        node.assert.strictEqual(allowed.deviceId, a.deviceId);
        isCode(
          await domain.auth.require(client, 'read-personal', foreign),
          'auth/denied',
        );
        isCode(
          await domain.auth.require(client, 'read-personal'),
          'auth/denied',
        );
        isCode(await domain.auth.require(client, 'unknown'), 'auth/denied');
        finish([client]);
      },
    );

    await section('Idle sessions expire and disconnects clean up', async () => {
      const client = createClient();
      const idle = patch({ idle: 40 });
      await login(client, b, full);
      node.assert.ok(domain.auth.principal(client));
      await wait(90);
      node.assert.strictEqual(domain.auth.principal(client), null);
      node.assert.strictEqual(domain.auth.total, 0);
      idle();
      const open = createClient();
      await login(open, b, full);
      const pending = await challenge(open);
      node.assert.ok(pending.challenge);
      node.assert.strictEqual(domain.auth.total, 1);
      node.assert.strictEqual(domain.auth.table.count(open), 1);
      open.close();
      node.assert.strictEqual(domain.auth.total, 0);
      node.assert.strictEqual(domain.auth.table.count(open), 0);
      node.assert.strictEqual(domain.auth.states.has(open), false);
      finish([client]);
    });

    await section(
      'The session count is bounded and re-login replaces',
      async () => {
        const first = createClient();
        const second = createClient();
        const limit = patch({ sessions: 1 });
        await login(first, b, full);
        isCode(await login(second, b, full), 'auth/busy');
        const replaced = await login(first, b, full);
        node.assert.ok(!(replaced instanceof DomainError));
        node.assert.strictEqual(domain.auth.total, 1);
        limit();
        finish([first, second]);
      },
    );
  },
});
