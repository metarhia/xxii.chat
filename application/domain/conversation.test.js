({
  name: 'Direct conversation store test',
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
    const record = open('application/static/conversation-record.js');
    const proofs = open('application/static/membership-proof.js');
    const protocol = open('application/static/auth.js');
    const session = open('test/fixtures/multi-device/session-client.js');
    const { INTERACTIVE } = build;

    const alice = await build.createUser(lib, 'conv-alice');
    await alice.admit('b', INTERACTIVE);
    await alice.admit('s', ['store-ciphertext'], 'none', 'server');
    const bob = await build.createUser(lib, 'conv-bob');
    await bob.admit('c', INTERACTIVE);
    const eve = await build.createUser(lib, 'conv-eve');
    const conversation = lib.ids.conversationIdOf(alice.userId, bob.userId);
    const scope = lib.scopes.directScope(conversation);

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
      const client = createClient(`10.0.3.${counter}`);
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

    const same = (actual, expected) => {
      const text = (value) => JSON.stringify(value);
      node.assert.strictEqual(text(actual), text(expected));
    };
    const isCode = (error, code) => {
      node.assert.ok(error instanceof DomainError, `${code} expected`);
      node.assert.strictEqual(error.code, code);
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

    const proofOf = (user) => proofs.proofOf(user.genesis.text, user.store);
    const requestOf = async (user, label, peer) => {
      const device = user.devices[label];
      const made = await record.createRequest({
        state: await user.state(),
        deviceId: device.deviceId,
        signPrivate: device.keys.signPrivate,
        peer: peer.userId,
      });
      return { made, args: { text: made.text, proof: await proofOf(user) } };
    };
    const acceptOf = async (user, label, made) => {
      const device = user.devices[label];
      const sealed = await record.createAccept({
        state: await user.state(),
        deviceId: device.deviceId,
        signPrivate: device.keys.signPrivate,
        request: made,
      });
      return { text: sealed.text, proof: await proofOf(user) };
    };

    const ring = lib.keyring.createKeyring();
    await ring.generate({ scope, owner: alice.userId });
    let counterOps = 0;
    const sealed = async (user, label, text) => {
      const device = user.devices[label];
      const state = await user.state();
      const result = await lib.operations.sealOperation({
        keyring: ring,
        scope,
        state,
        deviceId: device.deviceId,
        signPrivate: device.keys.signPrivate,
        type: 'delta',
        plaintext: new TextEncoder().encode(text),
        ctr: ++counterOps,
        ref: ring.latest(scope, alice.userId),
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
      for (const user of [alice, bob, eve]) {
        domain.auth.shared().cache.forget(user.userId);
      }
    };

    await t.test(
      'A request needs a member device of the initiator',
      async () => {
        await reset();
        const anonymous = createClient('10.0.0.8');
        const { args } = await requestOf(alice, 'a', bob);
        isCode(
          await domain.conversation.request(anonymous, args),
          'auth/required',
        );
        const s = await login(alice, 's');
        const stored = await requestOf(alice, 'a', bob);
        isCode(
          await domain.conversation.request(s, stored.args),
          'auth/denied',
        );
        const a = await login(alice, 'a');
        const other = await login(bob, 'a');
        isCode(
          await domain.conversation.request(other, stored.args),
          'conversation/forbidden',
        );
        const foreign = { ...stored.args, proof: await proofOf(bob) };
        isCode(
          await domain.conversation.request(a, foreign),
          'conversation/forbidden',
        );
        const broken = { ...stored.args, text: stored.args.text.slice(0, -4) };
        isCode(
          await domain.conversation.request(a, broken),
          'conversation/invalid',
        );
        const done = ok(await domain.conversation.request(a, stored.args));
        node.assert.strictEqual(done.status, 'stored');
        const again = ok(await domain.conversation.request(a, stored.args));
        node.assert.strictEqual(again.status, 'duplicate');
        const second = await requestOf(alice, 'b', bob);
        const b = await login(alice, 'b');
        isCode(
          await domain.conversation.request(b, second.args),
          'conversation/exists',
        );
      },
    );

    await t.test(
      'Only the peer accepts and only then storage opens',
      async () => {
        await reset();
        const a = await login(alice, 'a');
        const b = await login(alice, 'b');
        const c = await login(bob, 'c');
        const x = await login(bob, 'a');
        const e = await login(eve, 'a');
        const { made, args } = await requestOf(alice, 'a', bob);
        ok(await domain.conversation.request(a, args));
        const heard = x.events.filter(
          (i) => i.name === 'protected/conversation',
        );
        node.assert.strictEqual(heard.length, 1);
        node.assert.strictEqual(heard[0].data.conversation, conversation);
        node.assert.strictEqual(e.events.length, 0);
        const op = await sealed(alice, 'a', 'early');
        isCode(
          await domain.protected.push(a, { scope, ops: [op] }),
          'protected/forbidden',
        );
        isCode(
          await domain.protected.pull(c, { scope }),
          'protected/forbidden',
        );
        const theirs = ok(await domain.conversation.list(c, {}));
        node.assert.strictEqual(theirs.items.length, 1);
        node.assert.strictEqual(theirs.items[0].request, made.text);
        node.assert.strictEqual(theirs.items[0].accept, null);
        node.assert.strictEqual(
          ok(await domain.conversation.list(e, {})).total,
          0,
        );
        await node.assert.rejects(acceptOf(alice, 'a', made), {
          code: 'conversation/relation',
        });
        const stranger = await acceptOf(bob, 'c', made);
        isCode(
          await domain.conversation.accept(a, stranger),
          'conversation/forbidden',
        );
        isCode(await domain.conversation.accept(e, stranger), 'auth/denied');
        isCode(
          await domain.conversation.accept(b, stranger),
          'conversation/forbidden',
        );
        const accepted = await acceptOf(bob, 'c', made);
        node.assert.strictEqual(
          ok(await domain.conversation.accept(c, accepted)).status,
          'stored',
        );
        node.assert.strictEqual(
          ok(await domain.conversation.accept(c, accepted)).status,
          'duplicate',
        );
        const done = a.events.filter(
          (i) => i.name === 'protected/conversation',
        );
        node.assert.strictEqual(done.at(-1).data.kind, 'accept');
        node.assert.strictEqual(
          ok(await domain.protected.push(a, { scope, ops: [op] })).ops[0]
            .status,
          'stored',
        );
        isCode(
          await domain.conversation.drop(a, { conversation }),
          'conversation/exists',
        );
      },
    );

    await t.test('Records and envelopes follow the participants', async () => {
      await reset();
      const a = await login(alice, 'a');
      const s = await login(alice, 's');
      const c = await login(bob, 'c');
      const x = await login(bob, 'a');
      const e = await login(eve, 'a');
      const { made, args } = await requestOf(alice, 'a', bob);
      ok(await domain.conversation.request(a, args));
      ok(await domain.conversation.accept(c, await acceptOf(bob, 'c', made)));
      const op = await sealed(alice, 'a', 'hello bob');
      ok(await domain.protected.push(a, { scope, ops: [op] }));
      const seen = ok(await domain.protected.pull(c, { scope }));
      node.assert.strictEqual(seen.records.length, 1);
      node.assert.strictEqual(seen.records[0].text, op);
      for (const call of ['pull', 'subscribe']) {
        isCode(
          await domain.protected[call](e, { scope }),
          'protected/forbidden',
        );
      }
      isCode(
        await domain.protected.push(e, { scope, ops: [op] }),
        'protected/forbidden',
      );
      const bobOp = await sealed(bob, 'c', 'as bob');
      const bobRecord = lib.operations.readOperation(bobOp).header;
      node.assert.strictEqual(bobRecord.userId, bob.userId);
      const impostor = await sealed(alice, 'a', 'as alice');
      const asBob = await domain.protected.push(c, { scope, ops: [impostor] });
      node.assert.strictEqual(ok(asBob).ops[0].code, 'protected/user');
      const storage = ok(await domain.protected.pull(s, { scope }));
      node.assert.strictEqual(storage.records.length, 1);
      isCode(
        await domain.protected.push(s, { scope, ops: [op] }),
        'auth/denied',
      );
      const sender = await build.senderOf(alice, 'a');
      const made2 = await lib.direct.distributeDirect({
        scope,
        own: await alice.state(),
        peer: await bob.state(),
        keyring: lib.keyring.createKeyring(),
        sender,
      });
      const texts = made2.issued.envelopes.map((item) => item.text);
      const bobsDevices = [bob.devices.a.deviceId, bob.devices.c.deviceId];
      node.assert.ok(
        made2.issued.envelopes.some((item) =>
          bobsDevices.includes(item.recipient),
        ),
      );
      const pushed = ok(
        await domain.protected.push(a, { scope, envelopes: texts }),
      );
      node.assert.ok(
        pushed.envelopes.every((item) => item.status === 'stored'),
      );
      const forC = made2.issued.envelopes.filter(
        (item) => item.recipient === bob.devices.c.deviceId,
      );
      const got = ok(await domain.protected.pull(c, { scope }));
      same(
        got.envelopes.map((item) => item.text),
        forC.map((item) => item.text),
      );
      const other = ok(await domain.protected.pull(x, { scope }));
      node.assert.ok(
        other.envelopes.every(
          (item) => !forC.some((f) => f.text === item.text),
        ),
      );
      const bobPush = await domain.protected.push(c, {
        scope,
        envelopes: [texts[0]],
      });
      node.assert.strictEqual(ok(bobPush).envelopes[0].code, 'protected/user');
      const evil = lib.canonical.parseCanonical(texts[0]);
      evil.recipient = eve.devices.a.deviceId;
      const toEve = lib.canonical.canonicalText(evil);
      const refused = ok(
        await domain.protected.push(a, { scope, envelopes: [toEve] }),
      );
      node.assert.strictEqual(refused.envelopes[0].code, 'protected/recipient');
      const none = ok(
        await domain.protected.pull(e, {
          scope: lib.scopes.personalScope(eve.userId),
        }),
      );
      node.assert.strictEqual(none.records.length, 0);
    });

    await t.test(
      'Only users who share a conversation see each other',
      async () => {
        await reset();
        const a = await login(alice, 'a');
        const c = await login(bob, 'c');
        const e = await login(eve, 'a');
        const own = ok(await domain.chain.history(a, { user: alice.userId }));
        const before = await domain.chain.history(a, { user: bob.userId });
        isCode(before, 'chain/forbidden');
        const { made, args } = await requestOf(alice, 'a', bob);
        ok(await domain.conversation.request(a, args));
        const page = ok(await domain.chain.history(a, { user: bob.userId }));
        const bobHead = (await bob.store.status()).head;
        node.assert.strictEqual(page.head, bobHead);
        node.assert.ok(page.events.length > 0);
        node.assert.strictEqual(page.genesis, null);
        node.assert.strictEqual(own.genesis, undefined);
        const accepted = await acceptOf(bob, 'c', made);
        ok(await domain.conversation.accept(c, accepted));
        const known = ok(await domain.chain.history(a, { user: bob.userId }));
        node.assert.strictEqual(known.genesis, bob.genesis.text);
        const mine = ok(await domain.chain.history(c, { user: alice.userId }));
        node.assert.strictEqual(mine.genesis, alice.genesis.text);
        isCode(
          await domain.chain.history(e, { user: bob.userId }),
          'chain/forbidden',
        );
        isCode(
          await domain.chain.history(e, { user: alice.userId }),
          'chain/forbidden',
        );
        node.assert.ok(own.total > 0);
      },
    );

    await t.test('Pending requests can be dropped by either side', async () => {
      await reset();
      const a = await login(alice, 'a');
      const c = await login(bob, 'c');
      const e = await login(eve, 'a');
      const { args } = await requestOf(alice, 'a', bob);
      ok(await domain.conversation.request(a, args));
      isCode(
        await domain.conversation.drop(e, { conversation }),
        'conversation/unknown',
      );
      node.assert.strictEqual(
        ok(await domain.conversation.drop(c, { conversation })).status,
        'dropped',
      );
      node.assert.strictEqual(
        ok(await domain.conversation.list(a, {})).total,
        0,
      );
      ok(
        await domain.conversation.request(
          a,
          (await requestOf(alice, 'a', bob)).args,
        ),
      );
    });

    await t.test(
      'Updates register a local edit session and release it',
      async () => {
        await reset();
        const { storage: store, productId } = db.globalstorage;
        const target = productId(
          'conversation-evidence',
          'local:node-conversations',
          `conversation-evidence-${node.crypto.hash('sha256', conversation)}`,
        );
        const opened = [];
        const edit = store.edit.bind(store);
        const restore = patch(store, {
          async edit(id, options) {
            const session = await edit(id, options);
            opened.push(session);
            return session;
          },
        });
        const lease = { check: async () => {}, signal: undefined };
        try {
          const a = await login(alice, 'a');
          const c = await login(bob, 'c');
          const { args } = await requestOf(alice, 'a', bob);
          ok(await domain.conversation.request(a, args));
          node.assert.strictEqual(opened.length, 1);
          node.assert.strictEqual(opened[0].id, target);
          node.assert.strictEqual(opened[0].remote, 'released');
          node.assert.strictEqual(store.editing(target).length, 0);
          ok(await domain.conversation.drop(c, { conversation }));
          node.assert.strictEqual(opened.length, 2);
          node.assert.strictEqual(opened[1].remote, 'released');

          await node.assert.rejects(
            domain.conversation.update(conversation, { created: 0 }, lease),
            { code: 'conversation/invalid' },
          );
          node.assert.strictEqual(opened.length, 3);
          node.assert.strictEqual(opened[2].remote, 'released');
          node.assert.strictEqual(store.editing(target).length, 0);

          const gone = Object.assign(
            new Error('Edit base is no longer available'),
            {
              code: 'ECONFLICT',
            },
          );
          const undo = patch(store, {
            async set() {
              throw gone;
            },
          });
          const { args: again } = await requestOf(alice, 'a', bob);
          isCode(
            await domain.conversation.request(a, again),
            'conversation/invalid',
          );
          undo();
          node.assert.strictEqual(opened.at(-1).remote, 'released');
          node.assert.strictEqual(store.editing(target).length, 0);
        } finally {
          restore();
        }
      },
    );

    await t.test('Quotas bound requests and conversations', async () => {
      await reset();
      const a = await login(alice, 'a');
      const restore = patch(config.protected, { requests: 1 });
      ok(
        await domain.conversation.request(
          a,
          (await requestOf(alice, 'a', bob)).args,
        ),
      );
      isCode(
        await domain.conversation.request(
          a,
          (await requestOf(alice, 'a', eve)).args,
        ),
        'conversation/quota',
      );
      restore();
    });

    await t.test(
      'Conversations survive a restart without plaintext',
      async () => {
        await reset();
        const a = await login(alice, 'a');
        const c = await login(bob, 'c');
        const { made, args } = await requestOf(alice, 'a', bob);
        ok(await domain.conversation.request(a, args));
        ok(await domain.conversation.accept(c, await acceptOf(bob, 'c', made)));
        const secret = 'secret words for bob';
        const op = await sealed(alice, 'a', secret);
        ok(await domain.protected.push(a, { scope, ops: [op] }));
        await storage.restart();
        domain.auth.shared().cache.forget(alice.userId);
        domain.auth.shared().cache.forget(bob.userId);
        const again = await login(bob, 'c');
        const list = ok(await domain.conversation.list(again, {}));
        node.assert.strictEqual(list.items[0].accept !== null, true);
        const pulled = ok(await domain.protected.pull(again, { scope }));
        node.assert.strictEqual(pulled.records.length, 1);
        domain.auth.shared().cache.forget(alice.userId);
        const store = await domain.conversation.membership(alice.userId);
        node.assert.ok(store !== null);
        const status = await store.status();
        node.assert.strictEqual(status.head, (await alice.store.status()).head);
        const names = await node.fsp.readdir(storage.path, { recursive: true });
        for (const name of names) {
          const path = node.path.join(storage.path, name);
          const stat = await node.fsp.stat(path);
          if (!stat.isFile()) continue;
          const data = await node.fsp.readFile(path, 'utf8');
          node.assert.ok(!data.includes(secret));
        }
      },
    );

    await t.test(
      'An existing participant can present the original pair',
      async () => {
        await reset();
        const x = await login(bob, 'a');
        const e = await login(eve, 'a');
        const { args, made } = await requestOf(alice, 'b', bob);
        const answer = await acceptOf(bob, 'c', made);
        const proof = {
          request: args.text,
          accept: answer.text,
          from: args.proof,
          to: answer.proof,
        };
        const admit = (client, pair) => domain.conversation.admit(client, pair);

        isCode(await admit(e, proof), 'auth/denied');
        isCode(
          await admit(x, { ...proof, to: await proofOf(eve) }),
          'conversation/invalid',
        );
        const unrelated = await requestOf(alice, 'b', bob);
        isCode(
          await admit(x, { ...proof, request: unrelated.args.text }),
          'conversation/invalid',
        );
        node.assert.strictEqual(
          ok(await domain.conversation.list(x, {})).total,
          0,
        );

        same(ok(await admit(x, proof)), { status: 'stored' });
        same(ok(await admit(x, proof)), { status: 'duplicate' });
        const a = await login(alice, 'a');
        for (const client of [x, a]) {
          const { items } = ok(await domain.conversation.list(client, {}));
          node.assert.strictEqual(items.length, 1);
          node.assert.strictEqual(items[0].request, args.text);
          node.assert.strictEqual(items[0].accept, answer.text);
          ok(await domain.protected.pull(client, { scope }));
        }

        await reset();
        await alice.revoke('b');
        const fresh = { ...proof, from: await proofOf(alice) };
        const peer = await login(bob, 'a');
        isCode(await admit(peer, fresh), 'conversation/invalid');
        node.assert.strictEqual(
          ok(await domain.conversation.list(peer, {})).total,
          0,
        );
      },
    );

    for (const client of clients) client.close();
    await storage.close();
  },
});
