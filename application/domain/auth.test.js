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
    const build = open('test/fixtures/multi-device/account-build.js');
    const lib = await build.load();
    const protocol = open('application/static/auth.js');
    const session = open('test/fixtures/multi-device/session-client.js');
    const w = await build.createUser(lib, 'auth-w');
    const b = await w.add('b');
    const c = await w.add('c', 'storage');
    const a = w.devices.a;

    const createClient = (source = '10.0.0.1') => {
      const seen = [];
      const listeners = [];
      const on = (name, listener) => listeners.push(listener);
      const emit = (name, data) => seen.push({ name, data });
      const close = () => {
        for (const listener of listeners) listener();
      };
      const bound = session.createSession();
      const client = { events: seen, source, on, emit, close };
      return { ...client, ...session.SESSION, ...bound };
    };

    const ok = (value) => {
      node.assert.ok(!(value instanceof DomainError), `${value?.code}`);
      return value;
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

    const answerOf = async (client, issued, device, extra = {}) => {
      const keys = { deviceId: device.deviceId, ...device.keys };
      const { challenge } = issued;
      const channel = await session.channelOf(protocol, client, challenge);
      return protocol.answerChallenge({
        challenge,
        keys,
        descriptor: await session.descriptorOf(device),
        userId: w.userId,
        events: w.texts(),
        channel,
        ...extra,
      });
    };

    const login = async (client, device, extra = {}) => {
      const issued = await challenge(client);
      if (issued instanceof DomainError) return issued;
      const given = await answerOf(client, issued, device, extra);
      return domain.auth.authenticate(client, { response: given.text });
    };

    // Each section starts from the record in storage
    const forget = () => {
      domain.accounts.records.delete(w.userId);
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

    // The node is private: the account is accepted, and its first sign-in
    // founds its list
    const { userId } = w;
    const { records } = domain.admission;
    const isAdded = !records.has(userId);
    if (isAdded) records.set(userId, { state: 'accepted', at: Date.now() });

    await section('A guest challenge signs this home and session', async () => {
      const client = createClient();
      const nonce = node.crypto.randomUUID();
      const { challenge: text, node: info } = ok(
        await challenge(client, { nonce }),
      );
      const { id: sessionId } = JSON.parse(text);
      const { replica } = db.globalstorage.storage;
      const proof = { endpoint: ORIGIN, replica, nonce, sessionId };
      const { importKey, digest, verify } = npm.globalstorage;
      const key = await importKey(info.publicKey, 'sign', 'public');
      const fingerprint = await digest('xxii:node:key:1', info.publicKey);
      node.assert.strictEqual(info.fingerprint, fingerprint);
      for (const name in proof) {
        node.assert.strictEqual(info[name], proof[name]);
      }
      const purpose = 'xxii:node:descriptor:1';
      node.assert.ok(await verify(key, purpose, proof, info.signature));
      isCode(await challenge(client), 'guest/unavailable');
      const response = (await answerOf(client, { challenge: text }, a)).text;
      isCode(
        await domain.auth.authenticate(client, { response }),
        'guest/unavailable',
      );
      node.assert.strictEqual(domain.auth.states.get(client).failures, 1);
      const other = createClient();
      isCode(await challenge(other, { nonce: '' }), 'guest/unavailable');
      isCode(
        await challenge(other, { nonce, origin: `${ORIGIN}/path` }),
        'guest/unavailable',
      );
      const own = createClient();
      const principal = ok(await login(own, a));
      const describe = (endpoint) =>
        domain.auth.nodeInfo(own, { endpoint, nonce });
      isCode(await describe('https://other.example'), 'auth/origin');
      const home = ok(await describe(ORIGIN));
      node.assert.strictEqual(home.fingerprint, fingerprint);
      node.assert.strictEqual(home.sessionId, principal.sessionId);
      isCode(await challenge(own, { nonce }), 'guest/unavailable');
      finish([client, other, own]);
    });

    await section('Anonymous connections have no principal', async () => {
      const client = createClient();
      node.assert.strictEqual(domain.auth.principal(client), null);
      node.assert.strictEqual(domain.auth.principal({ client }), null);
      isCode(await domain.auth.require(client, 'read'), 'auth/required');
      node.assert.deepStrictEqual(
        JSON.stringify(domain.auth.session(client)),
        JSON.stringify({ authenticated: false }),
      );
      const forged = { userId: w.userId, deviceId: b.deviceId };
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
        const principal = await login(client, b);
        node.assert.ok(!(principal instanceof DomainError));
        node.assert.strictEqual(principal.userId, w.userId);
        node.assert.strictEqual(principal.deviceId, b.deviceId);
        node.assert.strictEqual(principal.kind, 'full');
        node.assert.strictEqual(principal.admin, false);
        const bound = domain.auth.principal({ client });
        node.assert.strictEqual(bound.deviceId, b.deviceId);
        node.assert.strictEqual(bound.sessionId, principal.sessionId);
        node.assert.strictEqual(domain.auth.principal(other), null);
        node.assert.strictEqual(
          domain.auth.session(client).authenticated,
          true,
        );
        const allowed = await domain.auth.require(client);
        node.assert.strictEqual(allowed.deviceId, b.deviceId);
        isCode(await domain.auth.require(other, 'read'), 'auth/required');
        finish([client, other]);
      },
    );

    await section('A session cannot move to another connection', async () => {
      const first = createClient();
      const second = createClient();
      const issued = await challenge(first);
      const given = await answerOf(first, issued, b);
      isCode(
        await domain.auth.authenticate(second, { response: given.text }),
        'auth/challenge',
      );
      node.assert.strictEqual(domain.auth.principal(second), null);
      const own = await challenge(second);
      const mine = await answerOf(second, own, b);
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
      const text = (await answerOf(donor, issued, b)).text;
      isCode(
        await domain.auth.authenticate(unbound, { response: text }),
        'auth/session',
      );
      const client = createClient();
      const again = await challenge(client);
      const given = await answerOf(client, again, b);
      client.protection.endpoint.state = 'closed';
      isCode(
        await domain.auth.authenticate(client, { response: given.text }),
        'auth/session',
      );
      node.assert.strictEqual(domain.auth.principal(client), null);
      node.assert.strictEqual(domain.auth.states.get(client).failures, 1);
      finish([client, unbound, plain]);
    });

    await section('An unknown account signs in with its events', async () => {
      const fresh = await build.createUser(lib, 'auth-fresh');
      const device = fresh.devices.a;
      const as = { userId: fresh.userId, events: fresh.texts() };
      const unknown = createClient();
      const bare = await login(unknown, device, { ...as, events: undefined });
      isCode(bare, 'auth/unknown-user');
      const founding = createClient();
      const principal = await login(founding, device, as);
      node.assert.strictEqual(principal.userId, fresh.userId);
      const kept = domain.auth.founding(founding);
      node.assert.strictEqual(kept.join(), fresh.texts().join());
      isCode(await domain.auth.require(founding), 'admission/required');
      const other = createClient();
      const foreign = { ...as, events: w.texts() };
      isCode(await login(other, device, foreign), 'auth/unknown-user');
      finish([unknown, founding, other]);
    });

    await section(
      'A response bound to another session is refused',
      async () => {
        const client = createClient();
        const relay = createClient('10.0.0.9');
        const issued = await challenge(client);
        const given = await answerOf(relay, issued, b);
        isCode(
          await domain.auth.authenticate(client, { response: given.text }),
          'auth/binding',
        );
        node.assert.strictEqual(domain.auth.principal(client), null);
        node.assert.strictEqual(domain.auth.states.get(client).failures, 1);
        const own = await challenge(client);
        const mine = await answerOf(client, own, b);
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
        const given = await answerOf(client, issued, b);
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
        const refused = answerOf(client, other, b, { expect });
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
      const given = await answerOf(client, issued, b);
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
        const given = await answerOf(second, issued, b);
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
          const given = await answerOf(client, issued, b);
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

    await section('Forged evidence does not authenticate', async () => {
      const client = createClient();
      const issued = await challenge(client);
      const given = await answerOf(client, issued, b);
      const forged = given.text.replaceAll(b.deviceId, a.deviceId);
      node.assert.notStrictEqual(forged, given.text);
      const refused = await domain.auth.authenticate(client, {
        response: forged,
      });
      node.assert.ok(refused instanceof DomainError);
      node.assert.strictEqual(domain.auth.principal(client), null);
      const stranger = await build.deviceOf(lib, 'auth-stranger', 'Stranger');
      const other = createClient();
      isCode(await login(other, stranger), 'auth/revoked');
      finish([client, other]);
    });

    await section('A removed device loses its session', async () => {
      const keep = createClient();
      const gone = createClient();
      const storage = await login(gone, c);
      node.assert.strictEqual(storage.kind, 'storage');
      const admin = await login(keep, a);
      node.assert.strictEqual(admin.admin, true);
      const events = [await w.remove('c')];
      ok(await domain.accounts.append(keep, { userId, events }));
      node.assert.strictEqual(domain.auth.principal(gone), null);
      const closed = gone.events.filter((item) => item.name === 'auth/closed');
      node.assert.strictEqual(closed.length, 1);
      node.assert.strictEqual(closed[0].data.reason, 'revoked');
      isCode(await domain.auth.require(gone, 'read'), 'auth/required');
      isCode(await login(gone, c), 'auth/revoked');
      finish([keep, gone]);
    });

    await section('Only a served device is known to Metacom', async () => {
      const client = createClient();
      ok(await login(client, a));
      const { token } = client.session;
      ok(await login(client, a));
      node.assert.notStrictEqual(client.session.token, token);
      domain.auth.close(client, 'expired');
      node.assert.strictEqual(client.session, null);
      const waiting = await build.createUser(lib, 'auth-waiting');
      const as = { userId: waiting.userId, events: waiting.texts() };
      const other = createClient();
      ok(await login(other, waiting.devices.a, as));
      node.assert.strictEqual(other.session, null);
      finish([client, other]);
    });

    await section('A storage device only reads', async () => {
      const keeper = await build.createUser(lib, 'auth-keeper');
      const kept = await keeper.add('s', 'storage');
      records.set(keeper.userId, { state: 'accepted', at: Date.now() });
      const as = { userId: keeper.userId, events: keeper.texts() };
      const owner = createClient();
      ok(await login(owner, keeper.devices.a, as));
      const client = createClient();
      ok(await login(client, kept, as));
      ok(await domain.auth.require(client, 'read'));
      isCode(await domain.auth.require(client, 'write'), 'auth/denied');
      ok(await domain.auth.require(owner, 'write'));
      records.delete(keeper.userId);
      finish([owner, client]);
    });

    await section('An administrator change reaches live sessions', async () => {
      const first = createClient();
      const second = createClient();
      ok(await login(first, a));
      ok(await login(second, b));
      const events = [await w.handOver('b')];
      ok(await domain.accounts.append(first, { userId, events }));
      node.assert.strictEqual(domain.auth.principal(first).admin, false);
      node.assert.strictEqual(domain.auth.principal(second).admin, true);
      finish([first, second]);
    });

    await section('Idle sessions expire and disconnects clean up', async () => {
      const client = createClient();
      const idle = patch({ idle: 40 });
      await login(client, b);
      node.assert.ok(domain.auth.principal(client));
      await wait(90);
      node.assert.strictEqual(domain.auth.principal(client), null);
      node.assert.strictEqual(domain.auth.total, 0);
      idle();
      const open = createClient();
      await login(open, b);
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
        await login(first, b);
        isCode(await login(second, b), 'auth/busy');
        const replaced = await login(first, b);
        node.assert.ok(!(replaced instanceof DomainError));
        node.assert.strictEqual(domain.auth.total, 1);
        limit();
        finish([first, second]);
      },
    );

    if (isAdded) records.delete(userId);
  },
});
