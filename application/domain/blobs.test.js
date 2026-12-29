({
  name: 'Blob store test',
  options: {},

  async run(t) {
    const open = node.module.createRequire(`${process.cwd()}/`);
    const { createKit } = open('./test/fixtures/multi-device/chats-kit.js');
    const { patch, createClient } = open(
      './test/fixtures/multi-device/session-client.js',
    );
    const isRefused = (value) => value instanceof DomainError;
    const kit = await createKit({ domain, network: '10.0.1', isRefused });
    const { ok, isCode } = kit;
    const service = domain.blobs;
    const { storage } = db.globalstorage;

    const alice = await kit.user('blob-alice');
    const bob = await kit.user('blob-bob');
    const eve = await kit.user('blob-eve');
    const writer = await kit.login(alice, 'a');
    const reader = await kit.login(bob, 'a');
    const stranger = await kit.login(eve, 'a');
    const opened = await kit.found(alice, 'a', { mode: 'open' });
    const general = opened.scope;
    const founded = { chat: general, ops: [opened.text] };
    node.assert.ok(!isRefused(await domain.chats.append(writer, founded)));

    const store = (bytes) => kit.store(storage, bytes);
    const fresh = (size = 64) => {
      const bytes = node.crypto.randomBytes(size);
      const id = node.crypto.hash('sha256', bytes);
      return { bytes, id, reference: { hash: 'sha256', digest: id, size } };
    };
    const write = (client, chat, operation, file, options = {}) =>
      service.transfer(client, {
        mode: 'write',
        chat,
        operation,
        id: file.id,
        reference: options.reference ?? file.reference,
      });
    const read = (client, chat, id, operation) =>
      service.transfer(client, { mode: 'read', chat, id, operation });
    const release = (client, grant) =>
      service.transfer(client, { mode: 'release', ...grant });
    const one = async (client, chat, text) => {
      const reply = ok(
        await domain.chats.append(client, { chat, ops: [text] }),
      );
      return reply.results[0];
    };
    const groupOf = async (client, owner, others, mode = 'ordinary') => {
      const add = others.map((user) => [user, 'member']);
      const { scope, text } = await kit.found(owner, 'a', { mode, add });
      node.assert.strictEqual(
        (await one(client, scope, text)).status,
        'stored',
      );
      return scope;
    };
    // A message with one file, a manifest or the clear bytes, of `parts`
    // files the author staged for it
    const send = async (client, user, scope, opId, digest, parts = 1) => {
      const size = 64;
      const mime = 'application/octet-stream';
      const file = {
        blob: digest,
        key: '',
        details: '',
        name: 'file.bin',
        mime,
        size,
      };
      const body = { ...kit.message('file'), files: [file] };
      const blobs = [digest];
      const fields = { scope, type: 'message', opId, blobs, parts, body };
      return one(client, scope, await kit.write(user, 'a', fields));
    };
    // Bytes stored and staged under one operation, as an upload leaves them
    const upload = async (scope, operation, userId, count) => {
      const files = [];
      for (let i = 0; i < count; i++) {
        const file = fresh(16);
        file.binary = await store(file.bytes);
        await service.stage(scope, operation, file.binary, userId);
        files.push(file);
      }
      return files;
    };
    const refsOf = async (scope, operation) => {
      const where = { operation };
      const query = { entity: 'blob-ref', scope, where, limit: 1000 };
      return (await storage.query(query)).items.length;
    };
    const isKept = async (files) => {
      const present = await Promise.all(
        files.map(({ binary }) => storage.binary.has(binary)),
      );
      return present.every(Boolean);
    };
    const isGone = async (files) => {
      const present = await Promise.all(
        files.map(({ binary }) => storage.binary.has(binary)),
      );
      return present.every((value) => !value);
    };

    await t.test('A transfer names a chat the account may use', async () => {
      const file = fresh();
      const operation = kit.randomId();
      const args = { chat: general, id: file.id, operation };
      isCode(
        await service.transfer(writer, { ...args, mode: 'copy' }),
        'protected/invalid',
      );
      isCode(
        await service.transfer(writer, { ...args, mode: 'read', id: 'x' }),
        'protected/invalid',
      );
      isCode(await write(writer, general, '', file), 'protected/invalid');
      const unknown = { ...args, mode: 'read', chat: 'nowhere' };
      isCode(await service.transfer(writer, unknown), 'chats/unknown');
      const owner = await kit.login(alice, 'a');
      const made = await kit.found(alice, 'a', { mode: 'ordinary' });
      const group = made.scope;
      isCode(await write(owner, group, operation, file), 'chats/forbidden');
      isCode(await write(stranger, group, operation, file), 'chats/forbidden');
      ok(await domain.chats.append(owner, { chat: group, ops: [made.text] }));
      const picture = ok(await write(owner, group, operation, file));
      node.assert.strictEqual(await release(owner, picture), true);
      isCode(await write(stranger, group, operation, file), 'chats/forbidden');
      isCode(
        await read(stranger, group, file.id, operation),
        'chats/forbidden',
      );
      const personal = `personal:${alice.userId}`;
      const foreign = await write(stranger, personal, operation, file);
      node.assert.ok(isRefused(foreign));
    });

    await t.test('A write names its bytes and stages a ref first', async () => {
      const file = fresh();
      const operation = kit.randomId();
      const wrong = [
        { ...file.reference, digest: fresh().id },
        { ...file.reference, hash: 'sha1' },
        { ...file.reference, size: 0 },
      ];
      for (const reference of wrong) {
        isCode(
          await write(writer, general, operation, file, { reference }),
          'protected/invalid',
        );
      }
      const huge = { ...file.reference, size: config.blobs.bytes + 1 };
      isCode(
        await write(writer, general, operation, file, { reference: huge }),
        'protected/size',
      );
      const grant = ok(await write(writer, general, operation, file));
      node.assert.strictEqual(grant.reference.namespace, 'files');
      const ref = await service.refOf(
        general,
        alice.userId,
        operation,
        file.id,
      );
      node.assert.ok(ref.data.staged > 0);
      node.assert.strictEqual(ref.data.userId, alice.userId);
      const resized = { ...file.reference, size: 65 };
      isCode(
        await write(writer, general, operation, file, { reference: resized }),
        'protected/record',
      );
      node.assert.strictEqual(await release(writer, grant), true);
      const binary = await store(file.bytes);
      const upload = ok(await write(writer, general, operation, file));
      node.assert.ok(upload.token);
      ok(await release(writer, upload));
      await service.stage(general, operation, binary, alice.userId);
      const again = ok(await write(writer, general, operation, file));
      node.assert.strictEqual(again.status, 'duplicate');
    });

    await t.test(
      'Stored bytes are uploaded or copied from an entry',
      async () => {
        const file = fresh();
        const sent = kit.randomId();
        const binary = await store(file.bytes);
        await service.stage(general, sent, binary, alice.userId);
        const other = kit.randomId();
        const uploads = async (client, operation) => {
          const grant = ok(await write(client, general, operation, file));
          node.assert.ok(grant.token);
          ok(await release(client, grant));
        };
        await uploads(writer, other);
        await uploads(reader, other);
        const copy = (from, ids = [file.id], operation = other) =>
          service.copy(reader, { chat: general, operation, from, ids });
        const source = { chat: general, operation: sent };
        isCode(await copy(source), 'protected/missing');
        const stored = await send(writer, alice, general, sent, file.id);
        node.assert.strictEqual(stored.status, 'stored');
        node.assert.strictEqual(ok(await copy(source)), true);
        const own = await service.refOf(general, bob.userId, other, file.id);
        node.assert.strictEqual(own.data.proven, true);
        const again = ok(await write(reader, general, other, file));
        node.assert.strictEqual(again.status, 'duplicate');
        const missing = [
          await copy(source, [fresh().id]),
          await copy(source, [file.id, fresh().id]),
          await copy({ chat: general, operation: kit.randomId() }),
          await copy({ chat: 'nowhere', operation: sent }),
          await copy({ chat: `personal:${alice.userId}`, operation: sent }),
        ];
        for (const refusal of missing) isCode(refusal, 'protected/missing');
        const many = Array.from({ length: 513 }, () => fresh().id);
        const invalid = [
          await copy(source, []),
          await copy(source, many),
          await copy(source, [file.id, file.id]),
          await copy(source, ['x']),
          await copy({ chat: general }),
        ];
        for (const refusal of invalid) isCode(refusal, 'protected/invalid');
        isCode(await copy(source, [file.id], sent), 'blob/sent');
      },
    );

    await t.test(
      'A copy takes each file while its source holds it',
      async () => {
        const files = [fresh(), fresh()];
        const sent = kit.randomId();
        for (const file of files) {
          file.binary = await store(file.bytes);
          await service.stage(general, sent, file.binary, alice.userId);
        }
        const size = 64;
        const mime = 'application/octet-stream';
        const named = files.map(({ id }) => ({
          blob: id,
          key: '',
          details: '',
          name: 'f',
          mime,
          size,
        }));
        const body = { ...kit.message('files'), files: named };
        const blobs = files.map(({ id }) => id);
        const fields = { scope: general, type: 'message', opId: sent, blobs };
        const text = await kit.write(alice, 'a', { ...fields, body });
        const stored = await one(writer, general, text);
        node.assert.strictEqual(stored.status, 'stored');
        const own = `personal:${alice.userId}`;
        const operation = kit.randomId();
        const from = { chat: general, operation: sent };
        const copy = (file) =>
          service.copy(writer, { chat: own, operation, from, ids: [file.id] });
        node.assert.strictEqual(ok(await copy(files[0])), true);
        await service.serial(general, () => service.dropPage(general, sent));
        isCode(await copy(files[1]), 'protected/missing');
        node.assert.strictEqual(
          await storage.binary.has(files[0].binary),
          true,
        );
        node.assert.strictEqual(
          await storage.binary.has(files[1].binary),
          false,
        );
      },
    );

    await t.test(
      'Another member reads every chunk, before any mark',
      async () => {
        const owner = await kit.login(alice, 'a');
        const scope = await groupOf(owner, alice, [bob]);
        const operation = kit.randomId();
        const files = await upload(scope, operation, alice.userId, 100);
        const [manifest, ...chunks] = files;
        const member = await kit.login(bob, 'a');
        isCode(
          await read(member, scope, chunks[0].id, operation),
          'protected/missing',
        );
        const sent = await send(
          owner,
          alice,
          scope,
          operation,
          manifest.id,
          100,
        );
        node.assert.strictEqual(sent.status, 'stored');
        const last = chunks.at(-1);
        const ref = await service.refOf(
          scope,
          alice.userId,
          operation,
          last.id,
        );
        node.assert.ok(ref.data.staged > 0);
        for (const file of files) {
          const grant = ok(await read(member, scope, file.id, operation));
          node.assert.strictEqual(grant.reference.digest, file.id);
          ok(await release(member, grant));
        }
        const elsewhere = kit.randomId();
        isCode(
          await read(member, scope, last.id, elsewhere),
          'protected/missing',
        );
        isCode(
          await read(stranger, scope, last.id, operation),
          'chats/forbidden',
        );
        isCode(await write(owner, scope, operation, fresh()), 'blob/sent');
        await node.assert.rejects(
          service.stage(scope, operation, fresh().reference, alice.userId),
          { code: 'blob/sent' },
        );
      },
    );

    await t.test(
      'The sweep keeps a sent file, frees an abandoned one',
      async () => {
        const owner = await kit.login(alice, 'a');
        const scope = await groupOf(owner, alice, [bob]);
        const sentOp = kit.randomId();
        const sent = await upload(scope, sentOp, alice.userId, 3);
        const foreign = await upload(scope, sentOp, bob.userId, 1);
        const quiet = kit.randomId();
        const silent = await upload(scope, quiet, alice.userId, 1);
        const stored = await send(owner, alice, scope, quiet, silent[0].id);
        node.assert.strictEqual(stored.status, 'stored');
        const plain = kit.randomId();
        const unused = await upload(scope, plain, alice.userId, 2);
        const text = await kit.write(alice, 'a', {
          scope,
          type: 'message',
          opId: plain,
          body: kit.message('no files'),
        });
        node.assert.strictEqual(
          (await one(owner, scope, text)).status,
          'stored',
        );
        const lostOp = kit.randomId();
        const lost = await upload(scope, lostOp, alice.userId, 3);
        ok(await send(owner, alice, scope, sentOp, sent[0].id, 3));
        await service.sweep(Date.now() - 60000);
        node.assert.strictEqual(await refsOf(scope, lostOp), 3);
        await service.sweep(Date.now() + 1);
        for (const file of sent) {
          const ref = await service.refOf(scope, alice.userId, sentOp, file.id);
          node.assert.strictEqual(ref.data.staged, 0);
        }
        node.assert.ok(await isKept(sent));
        node.assert.strictEqual(await refsOf(scope, sentOp), 3);
        node.assert.ok(await isGone(foreign));
        node.assert.strictEqual(await refsOf(scope, lostOp), 0);
        node.assert.ok(await isGone(lost));
        node.assert.strictEqual(await refsOf(scope, plain), 0);
        node.assert.ok(await isGone(unused));
        const member = await kit.login(bob, 'a');
        const grant = ok(await read(member, scope, sent[2].id, sentOp));
        ok(await release(member, grant));
      },
    );

    await t.test(
      'Erasing frees every ref of the entry, after a crash too',
      async () => {
        const owner = await kit.login(alice, 'a');
        const scope = await groupOf(owner, alice, [bob]);
        const operation = kit.randomId();
        const files = await upload(scope, operation, alice.userId, 100);
        const foreign = await upload(scope, operation, bob.userId, 1);
        ok(await send(owner, alice, scope, operation, files[0].id, 100));
        const removal = await kit.write(alice, 'a', {
          scope,
          type: 'delete',
          target: operation,
          body: { at: 1 },
        });
        node.assert.strictEqual(
          (await one(owner, scope, removal)).status,
          'stored',
        );
        const { products } = db.globalstorage;
        const options = { entity: 'erase-due', scope };
        const due = (await products.read(operation, options)).data;
        const logOf = domain.chats.logOf.bind(domain.chats);
        const erased = (scope) => {
          const log = logOf(scope);
          const read = async (args) => {
            const page = await log.read(args);
            const entries = page.entries.map((entry) => ({
              ...entry,
              erased: true,
            }));
            return { ...page, entries };
          };
          return new Proxy(log, {
            get(target, name) {
              if (name === 'read') return read;
              const value = Reflect.get(target, name);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
        };
        const restore = patch(domain.chats, { logOf: erased });
        try {
          const now = due.due + 1;
          const isLeft = await domain.chats.serial(scope, () =>
            domain.chats.freeOne(due, now),
          );
          node.assert.strictEqual(isLeft, true);
          const left = await refsOf(scope, operation);
          node.assert.ok(left > 0 && left < 101, `${left}`);
          node.assert.ok(await products.read(operation, options));
          await domain.chats.freeErased(now);
        } finally {
          restore();
        }
        node.assert.strictEqual(await refsOf(scope, operation), 0);
        node.assert.ok(await isGone([...files, ...foreign]));
        node.assert.strictEqual(await products.read(operation, options), null);
      },
    );

    await t.test(
      'An entry names exactly the parts its author staged',
      async () => {
        const owner = await kit.login(alice, 'a');
        const scope = await groupOf(owner, alice, [bob]);
        const operation = kit.randomId();
        const [first] = await upload(scope, operation, alice.userId, 3);
        await upload(scope, operation, bob.userId, 1);
        for (const parts of [2, 4]) {
          const sent = await send(
            owner,
            alice,
            scope,
            operation,
            first.id,
            parts,
          );
          node.assert.strictEqual(sent.code, 'entry/blobs');
        }
        const sent = await send(owner, alice, scope, operation, first.id, 3);
        node.assert.strictEqual(sent.status, 'stored');
      },
    );

    await t.test('An unfinished ref never opens an existing body', async () => {
      const op = kit.randomId();
      const other = fresh();
      const binary = await store(other.bytes);
      const grant = ok(await write(writer, general, op, other));
      await release(writer, grant);
      const [file] = await upload(general, op, alice.userId, 1);
      const sent = await send(writer, alice, general, op, file.id);
      node.assert.strictEqual(sent.status, 'stored');
      const found = await read(reader, general, other.id, op);
      if (found.token) await release(reader, found);
      isCode(found, 'protected/missing');
      await service.sweep(Date.now() + 1);
      node.assert.strictEqual(await storage.binary.has(binary), false);
    });

    await t.test('Every proven chunk must still be here', async () => {
      const opId = kit.randomId();
      const [manifest, chunk] = await upload(general, opId, alice.userId, 2);
      await storage.binary.remove(chunk.binary);
      const sent = await send(writer, alice, general, opId, manifest.id, 2);
      node.assert.strictEqual(sent.code, 'entry/blobs');
    });

    let serial = 0;
    const direct = async (run) => {
      serial++;
      const a = await kit.user(`guest-${serial}`);
      const b = await kit.user(`host-${serial}`);
      const { scope: chat, clients } = await kit.direct(a, b);
      const { auth, accounts, admission, conversation, guests } = domain;
      const id = chat.slice(7);
      const pair = conversation.table.get(id);
      const { userId } = a;
      const { deviceId } = a.devices.a;
      const guest = createClient('10.0.1.252');
      const controller = new AbortController();
      const session = {
        conversation: id,
        userId,
        deviceId,
        chat,
        peer: b.userId,
        sessionId: kit.randomId(),
        request: pair.digest,
        usedAt: Date.now(),
        controller,
        signal: controller.signal,
      };
      auth.states.set(guest, { guest: 'https://chat.example' });
      guests.sessions.set(guest, session);
      accounts.foreign.set(userId, { state: a.state() });
      const { serves } = admission;
      const restore = patch(admission, {
        serves: (who) => who.userId !== userId && serves(who),
      });
      const undo = patch(pair, { foreign: userId });
      conversation.index(pair);
      try {
        const keys = await kit.keysFor(a, 'a', chat, [a, b]);
        const file = fresh();
        const operation = kit.randomId();
        const seal = (user, parts = 1) =>
          kit.seal(user, 'a', keys.key, {
            scope: chat,
            type: 'message',
            opId: operation,
            blobs: [file.id],
            parts,
            body: kit.message('file'),
          });
        const op = await seal(a);
        const args = {
          chat,
          operation,
          mode: 'write',
          op,
          id: file.id,
          reference: file.reference,
        };
        const owner = clients[1];
        const ask = (client, change) =>
          service.transfer(client, { ...args, ...change });
        const access = (client, { token }) =>
          db.globalstorage.permissions.use(token, { client });
        await run({
          guest,
          owner,
          userId,
          pair,
          session,
          keys,
          file,
          args,
          ask,
          access,
          other: await seal(b),
          two: await seal(a, 2),
        });
      } finally {
        guests.end(guest);
        restore();
        undo();
        conversation.index(pair);
        accounts.foreign.delete(userId);
      }
    };

    await t.test('Only a signed file of this conversation goes in', () =>
      direct(async ({ guest, owner, args, other, ask }) => {
        const { chat, operation, op, reference } = args;
        const denied = 'guest/unavailable';
        const wrong = fresh();
        const forged = op.replace('"seen":0', '"seen":1');
        const changes = [
          { op: undefined },
          { op: other },
          { op: forged },
          { chat: general },
          { operation: kit.randomId() },
          { id: wrong.id, reference: wrong.reference },
          { reference: { ...reference, digest: wrong.id } },
          { reference: { ...reference, size: 0 } },
          { mode: 'read' },
        ];
        for (const change of changes) {
          isCode(await ask(guest, change), denied);
        }
        isCode(await service.copy(guest, {}), denied);
        const local = [
          { operation: kit.randomId() },
          { chat: general },
          { op: forged },
        ];
        for (const change of local) {
          node.assert.ok(isRefused(await ask(owner, change)));
        }
        node.assert.strictEqual(await refsOf(chat, operation), 0);
      }),
    );

    await t.test('A pair signs its files, also from another node', () =>
      direct(async ({ userId, pair, args }) => {
        const { foreign } = domain.accounts;
        const stranger = await kit.user('stranger');
        foreign.set(stranger.userId, { state: stranger.state() });
        const local = pair.from === userId ? pair.to : pair.from;
        const lease = { scope: args.chat, principal: { userId: local } };
        const signer = await service.signerOf(lease, userId);
        node.assert.strictEqual(signer.userId, userId);
        const others = [stranger.userId, alice.userId];
        try {
          for (const id of others) {
            node.assert.strictEqual(await service.signerOf(lease, id), null);
          }
        } finally {
          foreign.delete(stranger.userId);
        }
      }),
    );

    await t.test('Two writers prove one file under its signer', () =>
      direct(
        async ({ guest, owner, userId, args, keys, ask, access, file }) => {
          const { chat, operation, id, op } = args;
          const [first, second] = await Promise.all([ask(guest), ask(owner)]);
          const { reference } = ok(first);
          const grant = access(guest, first);
          node.assert.throws(() => access(owner, first));
          await node.assert.rejects(grant.binary('read', reference));
          await node.assert.rejects(
            grant.binary('write', { ...reference, size: 1 }),
          );
          await node.assert.rejects(
            grant.binary('write', { ...reference, digest: fresh().id }),
          );
          await grant.binary('write', reference);
          const resized = { ...file.reference, size: 1 };
          isCode(await ask(guest, { reference: resized }), 'guest/unavailable');
          const local = access(owner, ok(second));
          const binary = await store(file.bytes);
          await local.publishedBinary(binary);
          await grant.publishedBinary(binary);
          node.assert.strictEqual(await refsOf(chat, operation), 1);
          const ref = await service.refOf(chat, userId, operation, id);
          node.assert.ok(ref.data.proven);
          node.assert.strictEqual((await ask(guest)).status, 'duplicate');
          node.assert.strictEqual(await release(guest, first), true);
          node.assert.strictEqual(await release(owner, second), true);
          node.assert.strictEqual(
            (await one(owner, chat, keys.text)).status,
            'stored',
          );
          node.assert.strictEqual(
            (await one(owner, chat, op)).status,
            'stored',
          );
          isCode(await ask(guest), 'blob/sent');
          isCode(await ask(owner), 'blob/sent');
          isCode(await read(guest, chat, id, operation), 'guest/unavailable');
          ok(await release(owner, ok(await read(owner, chat, id, operation))));
        },
      ),
    );

    await t.test(
      'A changed session or policy stops ranges and publication',
      () =>
        direct(async ({ guest, owner, pair, session, args, ask, access }) => {
          const first = ok(await ask(guest));
          const grant = access(guest, first);
          const local = ok(await ask(owner));
          const second = access(owner, local);
          const { reference } = first;
          const { sessionId } = session;
          session.sessionId = kit.randomId();
          await node.assert.rejects(grant.binary('write', reference));
          session.sessionId = sessionId;
          const { refOf } = service;
          const restore = patch(service, {
            async refOf(...args) {
              const ref = await refOf(...args);
              pair.blocked = true;
              return ref;
            },
          });
          try {
            await node.assert.rejects(grant.publishedBinary(reference));
            await node.assert.rejects(second.binary('write', reference));
            await node.assert.rejects(second.publishedBinary(reference));
            isCode(await ask(guest), 'guest/unavailable');
            const ref = await refOf(
              args.chat,
              session.userId,
              args.operation,
              args.id,
            );
            node.assert.strictEqual(ref.data.proven, false);
          } finally {
            restore();
            pair.blocked = false;
            await release(owner, local);
          }
        }),
    );

    await t.test('Guest grants share the account and node limits', () =>
      direct(async ({ guest, owner, userId, ask }) => {
        const { account, transfers, timeout } = config.blobs;
        node.assert.strictEqual(account, 16);
        node.assert.strictEqual(transfers, 256);
        node.assert.strictEqual(timeout, 120000);
        const restore = patch(config.blobs, { wait: 10 });
        const grants = [];
        try {
          for (let i = 0; i < account; i++) grants.push(ok(await ask(guest)));
          node.assert.strictEqual(service.held.get(userId).count, account);
          isCode(await ask(guest), 'blob/busy');
          config.blobs.transfers = account;
          isCode(await ask(owner), 'blob/busy');
        } finally {
          restore();
          for (const grant of grants) await release(guest, grant);
        }
        node.assert.strictEqual(service.used.count, 0);
      }),
    );

    await t.test('An entry takes no more files than its parts', () =>
      direct(async ({ guest, args, two, ask }) => {
        const chunk = fresh();
        const other = fresh();
        const named = (file) => ({ id: file.id, reference: file.reference });
        const asked = (file) => ask(guest, { op: two, ...named(file) });
        isCode(await ask(guest, named(chunk)), 'guest/unavailable');
        const grants = [ok(await asked(chunk))];
        isCode(await asked(other), 'guest/unavailable');
        grants.push(ok(await asked(chunk)), ok(await ask(guest, { op: two })));
        for (const grant of grants) await release(guest, grant);
        node.assert.strictEqual(await refsOf(args.chat, args.operation), 2);
      }),
    );

    await t.test('A closed chat gives files from the joining', async () => {
      const owner = await kit.login(alice, 'a');
      const member = await kit.login(bob, 'a');
      const made = await kit.found(alice, 'a', { mode: 'closed' });
      const { scope } = made;
      let roster = (await one(owner, scope, made.text)).seq;
      const file = fresh();
      const stored = async (text) => {
        const done = await one(owner, scope, text);
        node.assert.strictEqual(done.status, 'stored');
        return done.seq;
      };
      const change = async (add, remove) => {
        const body = {
          prior: roster,
          add: add.map((user) => ({ userId: user.userId, role: 'member' })),
          remove: remove.map((user) => user.userId),
        };
        const fields = { scope, type: 'members', body };
        roster = await stored(await kit.write(alice, 'a', fields));
      };
      const sealed = async (opId, people) => {
        const keys = await kit.keysFor(alice, 'a', scope, people);
        await stored(keys.text);
        const body = kit.message('file');
        const fields = { scope, type: 'message', opId, blobs: [file.id], body };
        await stored(await kit.seal(alice, 'a', keys.key, fields));
      };
      const copy = (client, operation, from) =>
        service.copy(client, {
          chat: scope,
          operation,
          from: { chat: scope, operation: from },
          ids: [file.id],
        });
      const old = kit.randomId();
      const binary = await store(file.bytes);
      await service.stage(scope, old, binary, alice.userId);
      await sealed(old, [alice]);
      await change([bob], []);
      isCode(await read(member, scope, file.id, old), 'protected/missing');

      const forwarded = kit.randomId();
      ok(await copy(owner, forwarded, old));
      await sealed(forwarded, [alice, bob]);
      const grant = ok(await read(member, scope, file.id, forwarded));
      isCode(await read(member, scope, file.id, old), 'protected/missing');
      isCode(await copy(member, kit.randomId(), old), 'protected/missing');

      await kit.add(alice, 'n');
      const device = await kit.login(alice, 'n');
      ok(await release(device, ok(await read(device, scope, file.id, old))));

      const { permissions } = db.globalstorage;
      const check = () =>
        permissions
          .use(grant.token, { client: member })
          .binary('read', grant.reference);
      await check();
      await change([], [bob]);
      await change([bob], []);
      await node.assert.rejects(check());
      isCode(
        await read(member, scope, file.id, forwarded),
        'protected/missing',
      );
      const foreign = { ...grant, token: kit.randomId() };
      node.assert.strictEqual(await release(member, foreign), false);
      node.assert.strictEqual(await release(owner, grant), false);
      node.assert.strictEqual(await release(member, grant), true);
      node.assert.strictEqual(await release(member, grant), false);
    });

    await t.test('Transfers wait for room, then the node is busy', async () => {
      const operation = kit.randomId();
      const [file] = await upload(general, operation, alice.userId, 1);
      ok(await send(writer, alice, general, operation, file.id));
      const restore = patch(config.blobs, { account: 1, wait: 200 });
      try {
        const first = ok(await read(writer, general, file.id, operation));
        isCode(await read(writer, general, file.id, operation), 'blob/busy');
        const waiting = read(writer, general, file.id, operation);
        await node.timers.promises.setTimeout(20);
        ok(await release(writer, first));
        const admitted = ok(await waiting);
        ok(await release(writer, admitted));
      } finally {
        restore();
      }
      node.assert.strictEqual(service.used.count, 0);
      node.assert.strictEqual(service.held.size, 0);
    });

    await t.test(
      'Uses of one file in two chats wait for each other',
      async () => {
        const file = fresh();
        const own = `personal:${alice.userId}`;
        const first = kit.randomId();
        const binary = await store(file.bytes);
        await service.stage(general, first, binary, alice.userId);
        const second = kit.randomId();
        await service.stage(own, second, binary, alice.userId);
        const dropOne = (scope, operation) =>
          service.serial(scope, () => service.dropPage(scope, operation));
        await dropOne(general, first);
        node.assert.strictEqual(await storage.binary.has(binary), true);
        const order = [];
        const gate = Promise.withResolvers();
        const reached = Promise.withResolvers();
        const { query } = storage;
        const isCollect = (options) =>
          options.entity === 'blob-ref' &&
          options.scope === undefined &&
          options.where?.digest === file.id;
        const remove = storage.binary.remove.bind(storage.binary);
        const restoreQuery = patch(storage, {
          async query(options) {
            const found = await query.call(storage, options);
            if (!isCollect(options)) return found;
            reached.resolve();
            await gate.promise;
            return found;
          },
        });
        const restoreRemove = patch(storage.binary, {
          async remove(target) {
            if (target.digest === file.id) order.push('remove');
            return remove(target);
          },
        });
        try {
          const dropping = dropOne(own, second);
          await reached.promise;
          const third = kit.randomId();
          const granted = write(writer, general, third, file).then((grant) => {
            order.push('grant');
            return grant;
          });
          await new Promise((resolve) => {
            setTimeout(resolve, 50);
          });
          node.assert.deepStrictEqual(order, []);
          gate.resolve();
          await dropping;
          const grant = ok(await granted);
          node.assert.deepStrictEqual(order, ['remove', 'grant']);
          node.assert.ok(grant.token, 'The bytes are uploaded again');
          ok(await release(writer, grant));
        } finally {
          restoreQuery();
          restoreRemove();
        }
      },
    );

    await t.test('One copy of the bytes serves two chats', async () => {
      const file = fresh();
      const own = `personal:${alice.userId}`;
      const binary = await store(file.bytes);
      const first = kit.randomId();
      const second = kit.randomId();
      await service.stage(general, first, binary, alice.userId);
      await service.stage(own, second, binary, alice.userId);
      node.assert.strictEqual(binary.namespace, 'files');
      await service.serial(general, () => service.dropPage(general, first));
      node.assert.strictEqual(await storage.binary.has(binary), true);
      await service.serial(own, () => service.dropPage(own, second));
      node.assert.strictEqual(await storage.binary.has(binary), false);
    });

    // Over the wire: each write grant needs the account's own bytes
    const { host, port } = application.server;
    const origin = `http://${host || '127.0.0.1'}:${port}`;
    const { connectAs } = open('./test/fixtures/multi-device/node-client.js');
    const local = await npm.globalstorage.open({ memory: true });
    const manifestOf = async (bytes) => {
      const namespace = 'local';
      const draft = await local.binary.open({ namespace, size: bytes.length });
      try {
        await draft.write(bytes, 0);
        const sealed = await draft.seal();
        const reader = await local.binary.openSealed(sealed);
        const { manifest } = reader;
        await reader.close();
        return manifest;
      } finally {
        await draft.close();
      }
    };
    const carol = await kit.user('blob-carol');
    const dave = await kit.user('blob-dave');
    await kit.login(carol, 'a');
    await kit.login(dave, 'a');
    const wires = await Promise.all([
      connectAs(origin, carol),
      connectAs(origin, dave),
    ]);
    for (const wire of wires) {
      await wire.load('blob', 'globalstorage');
    }
    const [carolWire, daveWire] = wires;
    let streams = 0;
    const granted = (wire, operation, bytes) => {
      const digest = node.crypto.hash('sha256', bytes);
      const reference = { hash: 'sha256', digest, size: bytes.length };
      return wire.api.blob.transfer({
        mode: 'write',
        chat: general,
        operation,
        id: digest,
        reference,
      });
    };
    const finish = (wire, grant) =>
      wire.api.globalstorage.finish({
        token: grant.token,
        reference: grant.reference,
      });
    const put = async (wire, grant, bytes) => {
      const api = wire.api.globalstorage;
      const { token, reference } = grant;
      const manifest = await manifestOf(bytes);
      const ranges = await api.prepare({ token, reference, manifest });
      const stream = wire.createStream(`up-${++streams}`, bytes.length);
      const written = api.writeRanges({
        token,
        reference,
        ranges,
        streamId: stream.id,
      });
      await stream.write(bytes);
      await stream.end();
      await written;
      return finish(wire, grant);
    };
    const failed = (promise) =>
      promise.then(
        () => null,
        (error) => error,
      );
    const sendBy = async (user, operation, bytes) => {
      const client = await kit.login(user, 'a');
      const digest = node.crypto.hash('sha256', bytes);
      return send(client, user, general, operation, digest);
    };
    const provenOf = async (user, operation, bytes) => {
      const digest = node.crypto.hash('sha256', bytes);
      const ref = await service.refOf(general, user.userId, operation, digest);
      return ref?.data.proven === true;
    };

    await t.test(
      'A new grant resumes only this device and operation',
      async () => {
        const operation = kit.randomId();
        const bytes = node.crypto.randomBytes(5 * 1024 * 1024);
        const manifest = await manifestOf(bytes);
        const first = await granted(carolWire, operation, bytes);
        const { token, reference } = first;
        const api = carolWire.api.globalstorage;
        await api.prepare({ token, reference, manifest });
        const end = manifest.chunkSize;
        const stream = carolWire.createStream(`up-${++streams}`, end);
        const writing = api.writeRanges({
          token,
          reference,
          ranges: [[0, end]],
          streamId: stream.id,
        });
        await stream.write(bytes.subarray(0, end));
        await stream.end();
        await writing;
        await carolWire.api.blob.transfer({ mode: 'release', token });
        const missing = async (wire, op) => {
          const grant = await granted(wire, op, bytes);
          const ranges = await wire.api.globalstorage.prepare({
            ...grant,
            manifest,
          });
          await wire.api.blob.transfer({ mode: 'release', token: grant.token });
          return ranges[0]?.[0] ?? bytes.length;
        };
        node.assert.strictEqual(await missing(daveWire, operation), 0);
        node.assert.strictEqual(await missing(carolWire, kit.randomId()), 0);
        node.assert.strictEqual(await missing(carolWire, operation), end);
      },
    );

    await t.test('Two accounts upload one picture', async () => {
      const bytes = node.crypto.randomBytes(1024);
      const first = kit.randomId();
      const grant = await granted(carolWire, first, bytes);
      node.assert.ok(grant.token);
      await put(carolWire, grant, bytes);
      node.assert.strictEqual(
        (await sendBy(carol, first, bytes)).status,
        'stored',
      );
      const second = kit.randomId();
      const other = await granted(daveWire, second, bytes);
      node.assert.ok(other.token, 'An upload, not a duplicate');
      await put(daveWire, other, bytes);
      node.assert.strictEqual(await provenOf(dave, second, bytes), true);
      node.assert.strictEqual(
        (await sendBy(dave, second, bytes)).status,
        'stored',
      );
    });

    await t.test('An expired upload starts again over kept bytes', async () => {
      const file = fresh();
      const { bytes, id } = file;
      const operation = kit.randomId();
      const grant = () => granted(carolWire, operation, bytes);
      await put(carolWire, await grant(), bytes);
      const other = kit.randomId();
      await put(daveWire, await granted(daveWire, other, bytes), bytes);
      const ref = await service.refOf(general, carol.userId, operation, id);
      await service.drop(general, ref);
      await service.collect(id);
      const again = await grant();
      node.assert.ok(again.token);
      await put(carolWire, again, bytes);
      node.assert.strictEqual(await provenOf(carol, operation, bytes), true);
    });

    await t.test('One account sends the same file twice', async () => {
      const bytes = node.crypto.randomBytes(1024);
      const first = kit.randomId();
      await put(carolWire, await granted(carolWire, first, bytes), bytes);
      const again = await granted(carolWire, first, bytes);
      node.assert.strictEqual(again.status, 'duplicate');
      const second = kit.randomId();
      const grant = await granted(carolWire, second, bytes);
      node.assert.ok(grant.token);
      await put(carolWire, grant, bytes);
      node.assert.strictEqual(
        (await sendBy(carol, first, bytes)).status,
        'stored',
      );
      node.assert.strictEqual(
        (await sendBy(carol, second, bytes)).status,
        'stored',
      );
      const third = kit.randomId();
      const from = { chat: general, operation: first };
      const ids = [node.crypto.hash('sha256', bytes)];
      const args = { chat: general, operation: third, from, ids };
      node.assert.strictEqual(await carolWire.api.blob.copy(args), true);
      node.assert.strictEqual(await provenOf(carol, third, bytes), true);
    });

    await t.test(
      'Finish without bytes is refused for a present digest',
      async () => {
        const bytes = node.crypto.randomBytes(1024);
        const first = kit.randomId();
        await put(carolWire, await granted(carolWire, first, bytes), bytes);
        const operation = kit.randomId();
        const grant = await granted(daveWire, operation, bytes);
        node.assert.ok(grant.token);
        const error = await failed(finish(daveWire, grant));
        node.assert.strictEqual(error?.code, 404);
        node.assert.strictEqual(await provenOf(dave, operation, bytes), false);
        const sent = await sendBy(dave, operation, bytes);
        node.assert.strictEqual(sent.code, 'entry/blobs');
      },
    );

    await t.test('B finishes after A without bytes', async () => {
      const bytes = node.crypto.randomBytes(1024);
      const mine = kit.randomId();
      const theirs = kit.randomId();
      const first = await granted(carolWire, mine, bytes);
      const second = await granted(daveWire, theirs, bytes);
      node.assert.ok(first.token && second.token);
      await put(carolWire, first, bytes);
      const error = await failed(finish(daveWire, second));
      node.assert.strictEqual(error?.code, 404);
      node.assert.strictEqual(await provenOf(dave, theirs, bytes), false);
      await put(daveWire, second, bytes);
      node.assert.strictEqual(await provenOf(dave, theirs, bytes), true);
    });

    await t.test('Bytes of another digest are refused', async () => {
      const bytes = node.crypto.randomBytes(1024);
      const wrong = node.crypto.randomBytes(1024);
      const operation = kit.randomId();
      const grant = await granted(carolWire, operation, bytes);
      const error = await failed(put(carolWire, grant, wrong));
      node.assert.ok(error !== null);
      node.assert.strictEqual(await provenOf(carol, operation, bytes), false);
    });

    for (const wire of wires) wire.close();
    await local.close();

    await t.test('Accounts share the room and wait in turn', async () => {
      const limits = { transfers: 3, memory: 1000, share: 0.5, queue: 2 };
      const restore = patch(config.blobs, { ...limits, wait: 1000 });
      const turns = [];
      const take = (userId, cost, signal) => {
        const placed = service.acquire(userId, cost, signal);
        return Promise.resolve(placed).then((isPlaced) => {
          if (isPlaced) turns.push(userId);
          return isPlaced;
        });
      };
      try {
        node.assert.strictEqual(await take('a', 400), true);
        const call = new AbortController();
        const over = take('a', 200, call.signal);
        call.abort();
        node.assert.strictEqual(await over, false);
        node.assert.strictEqual(service.queued, 0);
        node.assert.strictEqual(await take('a', 100), true);
        node.assert.strictEqual(await take('c', 10), true);
        const late = [take('a', 50), take('a', 50)];
        node.assert.strictEqual(await take('a', 50), false);
        const other = take('b', 50);
        service.free('a', 400);
        service.free('a', 100);
        node.assert.deepStrictEqual(await Promise.all([...late, other]), [
          true,
          false,
          true,
        ]);
        node.assert.deepStrictEqual(turns.slice(3), ['a', 'b']);
        service.free('a', 50);
        service.free('b', 50);
        service.free('c', 10);
      } finally {
        restore();
      }
      node.assert.strictEqual(service.used.count, 0);
      node.assert.strictEqual(service.held.size, 0);
      node.assert.strictEqual(service.queued, 0);
    });
  },
});
