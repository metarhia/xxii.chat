({
  name: 'Protected store test',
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

    const alice = await build.createUser(lib, 'prot-alice');
    await alice.admit('b', INTERACTIVE);
    await alice.admit('s', ['store-ciphertext'], 'none', 'server');
    await alice.admit('c', INTERACTIVE);
    const bob = await build.createUser(lib, 'prot-bob');
    const scope = lib.scopes.personalScope(alice.userId);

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
      const client = createClient(`10.0.1.${counter}`);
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

    const push = (client, args) => domain.protected.push(client, args);
    const pull = (client, args) => domain.protected.pull(client, args);
    const subscribe = (client, args) =>
      domain.protected.subscribe(client, args);

    const isCode = (error, code) => {
      node.assert.ok(error instanceof DomainError);
      node.assert.strictEqual(error.code, code);
    };

    const same = (actual, expected) => {
      const text = (value) => JSON.stringify(value);
      node.assert.strictEqual(text(actual), text(expected));
    };

    const ok = (value) => {
      node.assert.ok(!(value instanceof DomainError), `${value?.code}`);
      return value;
    };

    const patch = (target, values) => {
      const previous = {};
      for (const key in values) {
        previous[key] = target[key];
        target[key] = values[key];
      }
      return () => {
        for (const key in previous) target[key] = previous[key];
      };
    };

    const rings = new Map();
    const ringOf = async (user) => {
      if (rings.has(user.userId)) return rings.get(user.userId);
      const ring = lib.keyring.createKeyring();
      const own = lib.scopes.personalScope(user.userId);
      await ring.generate({ scope: own, owner: user.userId });
      rings.set(user.userId, ring);
      return ring;
    };
    const ctrs = new Map();
    const sealed = async (user, label, text, target) => {
      const own = target ?? lib.scopes.personalScope(user.userId);
      const ring = await ringOf(user);
      const state = await user.state();
      const newest = ring.latest(own, user.userId);
      if (newest.epoch < state.epoch) {
        const epoch = state.epoch;
        await ring.generate({ scope: own, owner: user.userId, epoch });
      }
      const device = user.devices[label];
      const key = `${user.userId}/${label}`;
      const ctr = (ctrs.get(key) ?? 0) + 1;
      ctrs.set(key, ctr);
      const result = await lib.operations.sealOperation({
        keyring: ring,
        scope: own,
        state,
        deviceId: device.deviceId,
        signPrivate: device.keys.signPrivate,
        type: 'delta',
        plaintext: new TextEncoder().encode(text),
        ctr,
      });
      return result.text;
    };

    const { backendStorage } = open(
      'test/fixtures/multi-device/backend-storage.js',
    );
    const storage = await backendStorage({
      db: db.globalstorage,
      config: config.protected,
      domain,
    });
    const reset = async () => {
      await storage.reset();
      domain.auth.shared().cache.forget(alice.userId);
      domain.auth.shared().cache.forget(bob.userId);
    };

    await t.test(
      'An authenticated scope requires explicit persistence',
      async () => {
        await reset();
        const a = await login(alice, 'a');
        const restore = patch(config.protected, { persist: false });
        try {
          isCode(await pull(a, { scope }), 'protected/storage-disabled');
        } finally {
          restore();
        }
      },
    );

    await t.test('Only an authenticated member reaches the store', async () => {
      await reset();
      const anonymous = createClient('10.0.0.2');
      isCode(await pull(anonymous, { scope }), 'auth/required');
      const a = await login(alice, 'a');
      isCode(
        await push(a, { scope: 'files:' + alice.userId }),
        'protected/scope',
      );
      const direct = `direct:${alice.userId}_${bob.userId}`;
      isCode(await push(a, { scope: direct }), 'protected/forbidden');
      const other = lib.scopes.personalScope(bob.userId);
      isCode(await pull(a, { scope: other }), 'protected/forbidden');
      isCode(await push(a, { scope: 'nonsense' }), 'protected/scope');
    });

    await t.test('Records are stored, deduplicated and paged', async () => {
      await reset();
      const a = await login(alice, 'a');
      const b = await login(alice, 'b');
      const texts = [];
      for (let i = 0; i < 5; i++) texts.push(await sealed(alice, 'a', `n${i}`));
      const first = ok(await push(a, { scope, ops: texts }));
      same(
        first.ops.map((item) => [item.status, item.seq]),
        [1, 2, 3, 4, 5].map((seq) => ['stored', seq]),
      );
      const again = ok(await push(a, { scope, ops: [texts[1], texts[4]] }));
      same(
        again.ops.map((item) => [item.status, item.seq]),
        [
          ['duplicate', 2],
          ['duplicate', 5],
        ],
      );
      node.assert.strictEqual(again.head, 5);
      const page = ok(await pull(b, { scope, after: 0, limit: 2 }));
      same(
        page.records.map((item) => item.seq),
        [1, 2],
      );
      node.assert.strictEqual(page.records[0].text, texts[0]);
      node.assert.strictEqual(page.head, 5);
      const rest = ok(await pull(b, { scope, after: 2 }));
      same(
        rest.records.map((item) => item.seq),
        [3, 4, 5],
      );
      const none = ok(await pull(b, { scope, after: 5 }));
      same(none.records, []);
      const forged = JSON.parse(texts[0]);
      const swap = forged.ct.endsWith('AA') ? 'BB' : 'AA';
      forged.ct = forged.ct.slice(0, -2) + swap;
      const clash = ok(
        await push(a, {
          scope,
          ops: [JSON.stringify(forged)],
        }),
      );
      node.assert.strictEqual(clash.ops[0].status, 'rejected');
    });

    await t.test('A record names the user and scope', async () => {
      await reset();
      const a = await login(alice, 'a');
      const b = await login(alice, 'b');
      const bobs = await sealed(bob, 'a', 'bob note');
      const moved = lib.canonical.parseCanonical(bobs);
      moved.scope = scope;
      const hijack = lib.canonical.canonicalText(moved);
      const foreign = await sealed(alice, 'b', 'by another device');
      const result = ok(
        await push(a, {
          scope,
          ops: [bobs, hijack, foreign, 'not json', 7, '{}'],
        }),
      );
      same(
        result.ops.map((item) => item.code),
        [
          'protected/scope',
          'protected/user',
          'protected/device',
          'protected/record',
          'protected/size',
          'protected/record',
        ],
      );
      node.assert.strictEqual(result.head, 0);
      const own = await sealed(alice, 'b', 'mine');
      const stored = ok(await push(b, { scope, ops: [own] }));
      node.assert.strictEqual(stored.ops[0].status, 'stored');
    });

    await t.test('Capabilities decide who writes and reads', async () => {
      await reset();
      const a = await login(alice, 'a');
      const s = await login(alice, 's');
      const text = await sealed(alice, 'a', 'for storage');
      ok(await push(a, { scope, ops: [text] }));
      const stored = await sealed(alice, 's', 'by storage');
      isCode(await push(s, { scope, ops: [stored] }), 'auth/denied');
      const pulled = ok(await pull(s, { scope }));
      node.assert.strictEqual(pulled.records.length, 1);
      same(pulled.envelopes, []);
      ok(await subscribe(s, { scope }));
      const stranger = await login(bob, 'a');
      isCode(await pull(stranger, { scope }), 'protected/forbidden');
    });

    await t.test('Envelopes reach only the recipient device', async () => {
      await reset();
      const a = await login(alice, 'a');
      const b = await login(alice, 'b');
      const c = await login(alice, 'c');
      const s = await login(alice, 's');
      const state = await alice.state();
      const ring = await ringOf(alice);
      const sender = await build.senderOf(alice, 'a');
      const made = await lib.envelopes.distribute({
        scope,
        owner: alice.userId,
        groups: [{ state }],
        keyring: lib.keyring.createKeyring(),
        sender,
      });
      node.assert.ok(made.envelopes.length >= 2);
      const texts = made.envelopes.map((item) => item.text);
      const result = ok(await push(a, { scope, envelopes: texts }));
      const states = result.envelopes.map((item) => item.status);
      node.assert.ok(states.every((status) => status === 'stored'));
      const again = ok(await push(a, { scope, envelopes: texts }));
      const repeated = again.envelopes.map((item) => item.status);
      node.assert.ok(repeated.every((status) => status === 'duplicate'));
      const forB = made.envelopes.filter(
        (item) => item.recipient === alice.devices.b.deviceId,
      );
      const seen = ok(await pull(b, { scope }));
      same(
        seen.envelopes.map((item) => item.text),
        forB.map((item) => item.text),
      );
      const own = ok(await pull(a, { scope }));
      same(own.envelopes, []);
      const storage = ok(await pull(s, { scope }));
      same(storage.envelopes, []);
      const later = ok(
        await pull(b, {
          scope,
          envelopesAfter: seen.envelopes.at(-1).seq,
        }),
      );
      same(later.envelopes, []);
      void c;
      void ring;
    });

    await t.test('Envelopes for unfit recipients are refused', async () => {
      await reset();
      const a = await login(alice, 'a');
      const state = await alice.state();
      const sender = await build.senderOf(alice, 'a');
      const made = await lib.envelopes.distribute({
        scope,
        owner: alice.userId,
        groups: [{ state }],
        keyring: lib.keyring.createKeyring(),
        sender,
      });
      const original = made.envelopes[0].text;
      const changes = [
        { recipient: 'f'.repeat(64) },
        { recipient: alice.devices.s.deviceId },
        { deviceId: alice.devices.b.deviceId },
        { recipientUser: bob.userId },
        { scope: lib.scopes.personalScope(bob.userId) },
      ];
      const texts = changes.map((change) => {
        const body = lib.canonical.parseCanonical(original);
        return lib.canonical.canonicalText(Object.assign(body, change));
      });
      const result = ok(await push(a, { scope, envelopes: [...texts, 'x'] }));
      same(
        result.envelopes.map((item) => item.code),
        [
          'protected/recipient',
          'protected/recipient',
          'protected/user',
          'protected/user',
          'protected/user',
          'protected/record',
        ],
      );
    });

    await t.test('Quotas and rates bound every scope', async () => {
      await reset();
      const a = await login(alice, 'a');
      const small = patch(config.protected, { scopeRecords: 3, batch: 4 });
      const texts = [];
      for (let i = 0; i < 5; i++) texts.push(await sealed(alice, 'a', `q${i}`));
      isCode(await push(a, { scope, ops: texts }), 'protected/size');
      ok(await push(a, { scope, ops: texts.slice(0, 3) }));
      isCode(
        await push(a, { scope, ops: texts.slice(3, 4) }),
        'protected/quota',
      );
      ok(await push(a, { scope, ops: texts.slice(0, 2) }));
      small();
      const bytes = patch(config.protected, { scopeBytes: 10 });
      const extra = await sealed(alice, 'a', 'bytes');
      isCode(await push(a, { scope, ops: [extra] }), 'protected/quota');
      bytes();
      const rate = patch(config.protected, { rate: 1 });
      domain.protected.states.delete(a);
      ok(await pull(a, { scope }));
      isCode(await pull(a, { scope }), 'protected/rate');
      rate();
      domain.protected.states.delete(a);
      const pages = patch(config.protected, { pageBytes: 10, page: 2 });
      const page = ok(await pull(a, { scope }));
      node.assert.strictEqual(page.records.length, 1);
      pages();
    });

    await t.test('The number of users with a store is bounded', async () => {
      await reset();
      const a = await login(alice, 'a');
      const outsider = await login(bob, 'a');
      const own = lib.scopes.personalScope(bob.userId);
      const small = patch(config.protected, { users: 1 });
      ok(await pull(a, { scope }));
      isCode(await pull(outsider, { scope: own }), 'protected/quota');
      ok(await pull(a, { scope }));
      small();
      ok(await pull(outsider, { scope: own }));
    });

    await t.test('Subscribers hear about new data until revoked', async () => {
      await reset();
      const a = await login(alice, 'a');
      const b = await login(alice, 'b');
      const head = ok(await subscribe(b, { scope }));
      node.assert.strictEqual(head.head, 0);
      ok(await subscribe(b, { scope }));
      const text = await sealed(alice, 'a', 'wake up');
      ok(await push(a, { scope, ops: [text] }));
      same(
        b.events.map((event) => event.name),
        ['protected/head'],
      );
      node.assert.strictEqual(b.events[0].data.head, 1);
      node.assert.strictEqual(a.events.length, 0);
      await alice.revoke('b');
      await login(alice, 'a');
      const next = await sealed(alice, 'a', 'after revoke');
      ok(await push(a, { scope, ops: [next] }));
      const names = b.events.map((event) => event.name);
      same(names, ['protected/head', 'auth/closed']);
      const revoked = await pull(b, { scope });
      isCode(revoked, 'auth/required');
      b.close();
    });

    await t.test('Data survives a restart and holds no plaintext', async () => {
      await reset();
      const a = await login(alice, 'a');
      const secret = 'top secret note body';
      const text = await sealed(alice, 'a', secret);
      const first = ok(await push(a, { scope, ops: [text] }));
      const before = first.head;
      await storage.restart();
      const c = await login(alice, 'c');
      const page = ok(await pull(c, { scope }));
      node.assert.strictEqual(page.head, before);
      node.assert.strictEqual(page.records[page.records.length - 1].text, text);
      const names = await node.fsp.readdir(storage.path, { recursive: true });
      node.assert.ok(names.length > 0);
      for (const name of names) {
        const path = node.path.join(storage.path, name);
        const stat = await node.fsp.stat(path);
        if (!stat.isFile()) continue;
        const data = await node.fsp.readFile(path, 'utf8');
        node.assert.ok(!data.includes(secret));
      }
      const more = await sealed(alice, 'a', 'after restart');
      const added = ok(await push(a, { scope, ops: [more] }));
      node.assert.strictEqual(added.ops[0].seq, before + 1);
    });

    await t.test('Pruning needs a checkpoint over every record', async () => {
      await reset();
      const checkpoint = open('application/static/checkpoint.js');
      const a = await login(alice, 'a');
      const c = await login(alice, 'c');
      const texts = [];
      for (let i = 0; i < 3; i++) texts.push(await sealed(alice, 'a', `p${i}`));
      ok(await push(a, { scope, ops: texts }));
      const prune = (client) => domain.protected.prune(client, { scope });
      isCode(await prune(a), 'protected/uncovered');
      const leaf = async (text) => {
        const { header } = lib.operations.readOperation(text);
        const digest = await lib.operations.digestOf(text);
        return { deviceId: header.deviceId, opId: header.opId, digest };
      };
      const entries = [];
      for (const text of texts) entries.push(await leaf(text));
      const admin = alice.devices.a;
      const announce = async (list) => {
        const state = await alice.state();
        const made = await checkpoint.issueCheckpoint({
          state,
          issuer: admin.deviceId,
          signPrivate: admin.keys.signPrivate,
          scope,
          entries: list,
        });
        await alice.store.submit(made.event.text);
        const events = [made.event.text];
        ok(await domain.chain.announce(a, { events }));
      };
      await announce(entries.slice(0, 2));
      isCode(await prune(a), 'protected/uncovered');
      await announce(entries);
      isCode(await prune(c), 'auth/denied');
      const done = ok(await prune(a));
      node.assert.strictEqual(done.horizon, 3);
      const behind = ok(await pull(c, { scope, after: 0 }));
      node.assert.strictEqual(behind.horizon, 3);
      node.assert.strictEqual(behind.records.length, 0);
      node.assert.strictEqual(behind.head, 3);
      const again = ok(await push(a, { scope, ops: [texts[1]] }));
      same(
        again.ops.map((item) => [item.status, item.seq]),
        [['duplicate', 2]],
      );
      const fresh = await sealed(alice, 'a', 'after prune');
      const stored = ok(await push(a, { scope, ops: [fresh] }));
      node.assert.strictEqual(stored.ops[0].seq, 4);
      domain.protected.scopes.clear();
      const later = ok(await pull(c, { scope, after: 3 }));
      node.assert.strictEqual(later.horizon, 3);
      same(
        later.records.map((item) => item.seq),
        [4],
      );
      isCode(await prune(a), 'protected/uncovered');
      const direct = `direct:${alice.userId}_${bob.userId}`;
      isCode(
        await domain.protected.prune(a, { scope: direct }),
        'protected/forbidden',
      );
    });

    for (const client of clients) client.close();
    await storage.close();
  },
});
