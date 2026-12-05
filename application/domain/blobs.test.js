({
  name: 'Blob store test',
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
      return { events: seen, source, on, emit, close };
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
      const given = await protocol.answerChallenge({
        challenge: issued.challenge,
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

    const { backendStorage } = open(
      'test/fixtures/multi-device/backend-storage.js',
    );
    const storage = await backendStorage({
      db: db.globalstorage,
      config: config.protected,
      domain,
    });
    const priorPermissions = db.globalstorage.permissions;
    let service;
    let routes;
    const reconnect = async (reopen) => {
      service?.close();
      await reopen();
      const permissions = new npm.globalstorage.Permissions();
      db.globalstorage.permissions = permissions;
      const host = {
        register(unit, methods) {
          routes = methods;
        },
      };
      service = npm.globalstorage.registerStorage(
        host,
        db.globalstorage.storage,
        {
          permissions,
        },
      );
    };
    const reset = async () => {
      await reconnect(storage.reset);
      domain.auth.shared().cache.forget(alice.userId);
      domain.auth.shared().cache.forget(bob.userId);
    };

    const idOf = (bytes) => {
      const hash = node.crypto.createHash('sha256');
      hash.update(lib.canonical.prefix('file-blob'));
      return hash.update(bytes).digest('hex');
    };

    const streamOf = (bytes) => ({
      terminated: false,
      async *[Symbol.asyncIterator]() {
        yield bytes.subarray(0, 7);
        yield bytes.subarray(7);
      },
      async terminate() {
        this.terminated = true;
      },
    });

    const withStream = (client) => {
      client.createStream = (name, size, id) => {
        const chunks = [];
        const listeners = new Map();
        const stream = {
          id: id ?? 'stream',
          size,
          chunks,
          write: (chunk) => !!chunks.push(Buffer.from(chunk)),
          end: () => {
            stream.ended = true;
          },
          on: (event, listener) => listeners.set(event, listener),
          off: (event) => listeners.delete(event),
          toPromise: async () => {},
          terminate: async () => listeners.get('close')?.(),
        };
        client.last = stream;
        return stream;
      };
      return client;
    };

    const rawHash = (bytes) =>
      node.crypto.createHash('sha256').update(bytes).digest('hex');
    const checked = (result) => {
      if (result?.code !== undefined && result.message) throw result;
      return result;
    };
    const transfer = async (client, request, action) => {
      const grant = await domain.blobs.transfer(client, request);
      if (!grant.token) return grant;
      const { token, reference } = grant;
      try {
        return await action({ token, reference });
      } catch (error) {
        return error;
      } finally {
        await domain.blobs.transfer(client, {
          mode: 'release',
          token,
          reference,
        });
      }
    };

    const put = (client, id, bytes, size = bytes.length) => {
      const digest = rawHash(bytes);
      const offered = { digest, size };
      const request = { mode: 'write', scope, id, reference: offered };
      return transfer(client, request, async ({ token, reference }) => {
        const context = { client };
        client.getStream = () => streamOf(bytes);
        const manifest = { digest, size, chunkSize: 1024, chunks: [digest] };
        const options = { token, reference };
        checked(await routes.prepare({ ...options, manifest }, context));
        const write = {
          ...options,
          offset: 0,
          length: size,
          streamId: 'upload',
        };
        checked(await routes.writeRange(write, context));
        checked(await routes.finish(options, context));
        return { status: 'stored' };
      });
    };

    const fetched = (client, id, target = scope) =>
      transfer(client, { mode: 'read', scope: target, id }, async (options) => {
        const { reference } = options;
        const request = {
          ...options,
          offset: 0,
          length: reference.size,
          streamId: 's1',
        };
        checked(await routes.readRange(request, { client }));
        for (let i = 0; i < 200 && !client.last.ended; i++) {
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        return Buffer.concat(client.last.chunks);
      });

    const blob = (text) => Buffer.from(`ciphertext ${text}`.repeat(10));

    await t.test('Members of the scope store and read blobs', async () => {
      await reset();
      const a = withStream(await login(alice, 'a'));
      const c = withStream(await login(alice, 'c'));
      const data = blob('first');
      const id = idOf(data);
      node.assert.deepStrictEqual(ok(await put(a, id, data)), {
        status: 'stored',
      });
      node.assert.deepStrictEqual(ok(await put(c, id, data)), {
        status: 'duplicate',
      });
      same(ok(await domain.blobs.have(c, { scope, ids: [id] })), { ids: [id] });
      const other = idOf(blob('other'));
      same(ok(await domain.blobs.have(c, { scope, ids: [other, id] })), {
        ids: [id],
      });
      node.assert.ok((await fetched(c, id)).equals(data));
      const page = ok(await domain.blobs.list(c, { scope }));
      same(page.ids, [id]);
      node.assert.strictEqual(page.total, 1);
      node.assert.strictEqual(page.bytes, data.length);
      isCode(await fetched(c, other), 'protected/missing');
    });

    await t.test('A bare id is never permission', async () => {
      await reset();
      const a = withStream(await login(alice, 'a'));
      const data = blob('private');
      const id = idOf(data);
      ok(await put(a, id, data));
      const mine = bob.userId;
      const b = withStream(await login(bob, 'a'));
      const theirs = lib.scopes.personalScope(mine);
      same(ok(await domain.blobs.have(b, { scope: theirs, ids: [id] })), {
        ids: [],
      });
      const missing = await fetched(b, id, theirs);
      isCode(missing, 'protected/missing');
      isCode(await fetched(b, id), 'protected/forbidden');
      isCode(
        await domain.blobs.have(b, { scope, ids: [id] }),
        'protected/forbidden',
      );
      isCode(await put(b, id, data), 'protected/forbidden');
      const direct = `direct:${alice.userId}_${bob.userId}`;
      isCode(
        await domain.blobs.have(a, { scope: direct, ids: [] }),
        'protected/forbidden',
      );
      const filesScope = 'files:' + alice.userId;
      isCode(
        await domain.blobs.have(a, { scope: filesScope }),
        'protected/scope',
      );
      isCode(await domain.blobs.have(a, { scope: 'junk' }), 'protected/scope');
    });

    await t.test('Roles decide who may write and who may read', async () => {
      await reset();
      const a = withStream(await login(alice, 'a'));
      const s = withStream(await login(alice, 's'));
      const data = blob('stored by a storage device');
      const id = idOf(data);
      ok(await put(s, id, data));
      node.assert.ok((await fetched(a, id)).equals(data));
      node.assert.ok((await fetched(s, id)).equals(data));
      const anonymous = createClient('10.0.1.91');
      isCode(
        await domain.blobs.have(anonymous, { scope, ids: [] }),
        'auth/required',
      );
    });

    await t.test('Bad bytes, sizes and ids are refused', async () => {
      await reset();
      const a = withStream(await login(alice, 'a'));
      const data = blob('good');
      const id = idOf(data);
      isCode(await put(a, idOf(blob('different')), data), 'protected/record');
      isCode(await put(a, 'xyz', data), 'protected/invalid');
      const lie = await put(a, id, data, data.length + 1);
      node.assert.strictEqual(lie.code, 400);
      const restoreLimit = patch(config.protected, { blobBytes: 10 });
      isCode(await put(a, id, data), 'protected/size');
      restoreLimit();
      same(ok(await domain.blobs.have(a, { scope, ids: [id] })), { ids: [] });
      isCode(
        await domain.blobs.have(a, { scope, ids: ['zz'] }),
        'protected/size',
      );
    });

    await t.test('Quotas bound bytes and count per scope', async () => {
      await reset();
      const a = withStream(await login(alice, 'a'));
      const one = blob('one');
      const two = blob('two');
      const three = blob('three');
      const restoreBytes = patch(config.protected, {
        blobScopeBytes: one.length + two.length,
      });
      ok(await put(a, idOf(one), one));
      ok(await put(a, idOf(two), two));
      isCode(await put(a, idOf(three), three), 'protected/quota');
      restoreBytes();
      const restoreCount = patch(config.protected, { blobScopeCount: 2 });
      isCode(await put(a, idOf(three), three), 'protected/quota');
      restoreCount();
      ok(await put(a, idOf(three), three));
      const page = ok(await domain.blobs.list(a, { scope, limit: 2 }));
      node.assert.strictEqual(page.ids.length, 2);
      node.assert.ok(page.next);
      const rest = ok(await domain.blobs.list(a, { scope, after: page.next }));
      node.assert.strictEqual(rest.ids.length, 1);
      node.assert.strictEqual(rest.next, null);
    });

    await t.test('Blobs survive a restart and can be removed', async () => {
      await reset();
      const a = withStream(await login(alice, 'a'));
      const data = blob('persistent');
      const id = idOf(data);
      ok(await put(a, id, data));
      await reconnect(storage.restart);
      const page = ok(await domain.blobs.list(a, { scope }));
      node.assert.strictEqual(page.total, 1);
      node.assert.ok((await fetched(a, id)).equals(data));
      same(
        ok(await domain.blobs.remove(a, { scope, ids: [id, idOf(blob('z'))] })),
        {
          removed: 1,
        },
      );
      const after = ok(await domain.blobs.list(a, { scope }));
      node.assert.strictEqual(after.total, 0);
      node.assert.strictEqual(after.bytes, 0);
    });

    for (const client of clients) client.close();
    service?.close();
    db.globalstorage.permissions = priorPermissions;
    await storage.close();
  },
});
