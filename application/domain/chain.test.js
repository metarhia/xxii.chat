({
  name: 'Membership history API test',
  options: {},

  async run(t) {
    const ORIGIN = 'https://chat.example';
    const root = process.cwd();
    const open = (file) => {
      const path = node.path.join(root, file);
      return node.module.createRequire(path)(path);
    };
    const build = open('test/fixtures/multi-device/protected-build.js');
    const lib = await build.load();
    const protocol = open('application/static/auth.js');
    const session = open('test/fixtures/multi-device/session-client.js');
    const { INTERACTIVE } = build;

    const createClient = (source) => {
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

    let counter = 0;
    const clients = [];
    const login = async (user, label) => {
      counter++;
      const client = createClient(`10.0.2.${counter}`);
      clients.push(client);
      const issued = await domain.auth.challenge(client, {
        protocol: 1,
        suite: 'xxii-md-v1',
        origin: ORIGIN,
      });
      const device = user.devices[label];
      const keys = { deviceId: device.deviceId, ...device.keys };
      const channel = await session.channelOf(
        protocol,
        client,
        issued.challenge,
      );
      const given = await protocol.answerChallenge({
        challenge: issued.challenge,
        channel,
        keys,
        descriptor: device.record,
        genesis: user.genesis.text,
        store: user.store,
      });
      const principal = await domain.auth.authenticate(client, {
        response: given.text,
      });
      node.assert.ok(!(principal instanceof DomainError));
      return client;
    };

    const isCode = (error, code) => {
      node.assert.ok(error instanceof DomainError);
      node.assert.strictEqual(error.code, code);
    };

    const ok = (value) => {
      node.assert.ok(!(value instanceof DomainError), `${value?.code}`);
      return value;
    };

    const alice = await build.createUser(lib, 'chain-alice');
    await alice.admit('b', INTERACTIVE);
    const bob = await build.createUser(lib, 'chain-bob');
    const forget = () => {
      const { cache } = domain.auth.shared();
      cache.forget(alice.userId);
      cache.forget(bob.userId);
    };

    await t.test('Only an authenticated member reads history', async () => {
      forget();
      const anonymous = createClient('10.0.2.201');
      isCode(await domain.chain.history(anonymous, {}), 'auth/required');
      const a = await login(alice, 'a');
      const page = ok(await domain.chain.history(a, { after: 0 }));
      const { head } = await alice.store.status();
      node.assert.strictEqual(page.head, head);
      node.assert.strictEqual(page.total, page.events.length);
      const bad = await domain.chain.history(a, { after: -1 });
      isCode(bad, 'protected/invalid');
      const empty = ok(await domain.chain.history(a, { after: 0, limit: 0 }));
      node.assert.strictEqual(empty.events.length, 0);
      node.assert.strictEqual(empty.head, head);
    });

    await t.test('Announced events extend the known chain', async () => {
      forget();
      const a = await login(alice, 'a');
      await alice.admit('c', INTERACTIVE);
      const { head } = await alice.store.status();
      const all = await alice.store.historyTo(head);
      const before = ok(await domain.chain.history(a, {}));
      node.assert.strictEqual(before.total, all.length - 1);
      const done = ok(
        await domain.chain.announce(a, { events: all.slice(-1) }),
      );
      node.assert.strictEqual(done.head, head);
      node.assert.strictEqual(done.learned, 1);
      const after = ok(await domain.chain.history(a, {}));
      node.assert.strictEqual(after.total, all.length);
      const again = ok(await domain.chain.announce(a, { events: all }));
      node.assert.strictEqual(again.learned, 0);
    });

    await t.test('Foreign and tampered chains are refused', async () => {
      forget();
      const a = await login(alice, 'a');
      await bob.admit('b', INTERACTIVE);
      const { head: bobHead } = await bob.store.status();
      const foreign = await bob.store.historyTo(bobHead);
      isCode(
        await domain.chain.announce(a, { events: foreign }),
        'chain/unknown',
      );
      await alice.admit('d', INTERACTIVE);
      const { head } = await alice.store.status();
      const own = await alice.store.historyTo(head);
      const broken = lib.canonical.parseCanonical(own.at(-1));
      const tail = broken.sig.endsWith('AA') ? 'BB' : 'AA';
      broken.sig = broken.sig.slice(0, -2) + tail;
      const text = lib.canonical.canonicalText(broken);
      const result = await domain.chain.announce(a, { events: [text] });
      isCode(result, 'chain/invalid');
      isCode(await domain.chain.announce(a, { events: [1] }), 'chain/size');
      const crowd = new Array(65).fill('x');
      isCode(await domain.chain.announce(a, { events: crowd }), 'chain/size');
    });

    await t.test('A learned revocation closes the session', async () => {
      forget();
      const a = await login(alice, 'a');
      const b = await login(alice, 'b');
      const watcher = ok(await domain.chain.subscribe(b));
      node.assert.ok(watcher.head);
      await alice.revoke('b');
      const { head } = await alice.store.status();
      const all = await alice.store.historyTo(head);
      const known = ok(await domain.chain.history(a, {})).total;
      const events = all.slice(known);
      const done = ok(await domain.chain.announce(a, { events }));
      node.assert.strictEqual(done.learned, events.length);
      isCode(await domain.chain.history(b, {}), 'auth/required');
      const closed = b.events.some((item) => item.name === 'auth/closed');
      node.assert.ok(closed);
      const c = await login(alice, 'c');
      const page = ok(await domain.chain.history(c, {}));
      node.assert.strictEqual(page.head, head);
    });

    await t.test('Other devices hear about learned events', async () => {
      forget();
      const a = await login(alice, 'a');
      const c = await login(alice, 'c');
      ok(await domain.chain.subscribe(c));
      await alice.setPerms('c', ['read-personal', 'write-personal']);
      const { head } = await alice.store.status();
      const all = await alice.store.historyTo(head);
      const total = ok(await domain.chain.history(a, {})).total;
      ok(await domain.chain.announce(a, { events: all.slice(total) }));
      const heard = c.events.filter((i) => i.name === 'protected/membership');
      node.assert.strictEqual(heard.length, 1);
      node.assert.strictEqual(heard[0].data.head, head);
    });

    for (const client of clients) client.close();
    forget();
  },
});
