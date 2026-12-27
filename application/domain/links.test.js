({
  name: 'File links test',
  options: {},

  async run(t) {
    const open = node.module.createRequire(`${process.cwd()}/`);
    const { createKit } = open('./test/fixtures/multi-device/chats-kit.js');
    const { patch } = open('./test/fixtures/multi-device/session-client.js');
    const { connectGuest } = open(
      './test/fixtures/multi-device/node-client.js',
    );
    const isRefused = (value) => value instanceof DomainError;
    const kit = await createKit({ domain, network: '10.0.33', isRefused });
    const { ok, isCode } = kit;
    const service = domain.links;
    const { storage } = db.globalstorage;

    const store = (bytes) => kit.store(storage, bytes);
    const tokenOf = () => node.crypto.randomBytes(32).toString('base64url');
    const hashOf = (token) =>
      node.crypto.hash('sha256', Buffer.from(token, 'base64url'), 'base64url');

    // A file of the own list: the manifest is named, a chunk is not
    let count = 0;
    const fresh = async () => {
      const user = await kit.user(`link-${++count}`);
      await kit.add(user, 's', 'storage');
      const client = await kit.login(user, 'a');
      const scope = `personal:${user.userId}`;
      const files = [];
      for (let i = 0; i < 2; i++) {
        const bytes = node.crypto.randomBytes(64);
        const digest = node.crypto.hash('sha256', bytes);
        files.push({ digest, binary: await store(bytes) });
      }
      const [manifest, chunk] = files;
      const fields = { type: 'set', clear: 'f:1', prev: 0 };
      const made = await kit.personalEntry(user, 'a', {
        ...fields,
        blobs: [manifest.digest],
        parts: files.length,
      });
      for (const { binary } of files) {
        await domain.blobs.stage(scope, made.opId, binary, user.userId);
      }
      const ops = [made.text];
      const done = ok(await domain.chats.append(client, { chat: scope, ops }));
      node.assert.strictEqual(done.results[0].code, '');
      const operation = made.opId;
      return { user, client, scope, manifest, chunk, operation, made };
    };
    const linkOf = (owner, token = tokenOf()) => {
      const { client, manifest, operation } = owner;
      const args = { digest: manifest.digest, operation, hash: hashOf(token) };
      return service.link(client, args);
    };

    await t.test('The owner links a file of the own list', async () => {
      const owner = await fresh();
      const other = await fresh();
      const { client, manifest, chunk, operation } = owner;
      const hash = hashOf(tokenOf());
      const link = (args) =>
        service.link(client, { digest: manifest.digest, operation, ...args });
      isCode(await link({ hash: 'x' }), 'files/invalid');
      isCode(await link({ hash, digest: 'x' }), 'files/invalid');
      isCode(await link({ hash, operation: '' }), 'files/invalid');
      isCode(await link({ hash, digest: chunk.digest }), 'files/missing');
      isCode(await link({ hash, operation: kit.randomId() }), 'files/missing');
      const foreign = {
        digest: manifest.digest,
        operation,
        hash: hashOf(tokenOf()),
      };
      isCode(await service.link(other.client, foreign), 'files/missing');
      const storageDevice = await kit.login(owner.user, 's');
      isCode(await service.link(storageDevice, { ...foreign }), 'auth/denied');
      const view = ok(await link({ hash: foreign.hash }));
      node.assert.deepStrictEqual(Object.keys(view).toSorted(), [
        'created',
        'digest',
        'hash',
        'operation',
      ]);
      const again = ok(await link({ hash: foreign.hash }));
      node.assert.strictEqual(again.created, view.created);
      const taken = { ...foreign, digest: other.manifest.digest };
      isCode(await service.link(other.client, taken), 'files/invalid');
      const second = ok(await linkOf(owner));
      const third = ok(await linkOf(owner));
      const hashes = [view.hash, second.hash, third.hash].toSorted();
      const first = ok(await service.links(client, { limit: 2 }));
      node.assert.deepStrictEqual(
        Array.from(first.links, (item) => item.hash),
        hashes.slice(0, 2),
      );
      node.assert.strictEqual(first.next, hashes[1]);
      const rest = ok(
        await service.links(storageDevice, { after: first.next, limit: 2 }),
      );
      node.assert.deepStrictEqual(
        Array.from(rest.links, (item) => item.hash),
        hashes.slice(2),
      );
      node.assert.strictEqual(rest.next, null);
      const none = ok(await service.links(other.client, {}));
      node.assert.strictEqual(none.links.length, 0);
      isCode(await service.links(client, { limit: 257 }), 'files/invalid');
      node.assert.strictEqual(
        ok(await service.unlink(other.client, { hash: view.hash })),
        true,
      );
      node.assert.notStrictEqual(await service.recordOf(view.hash), null);
      ok(await service.unlink(client, { hash: view.hash }));
      node.assert.strictEqual(await service.recordOf(view.hash), null);
      ok(await service.unlink(client, { hash: view.hash }));
      const after = ok(await service.links(client, {}));
      node.assert.strictEqual(after.links.length, 2);
    });

    await t.test('Two requests compete for the last link', async () => {
      const owner = await fresh();
      const { user, client, manifest, operation } = owner;
      const { userId } = user;
      const digest = manifest.digest;
      const use = `${userId} ${operation}`;
      const records = new Map();
      for (let i = 0; i < 511; i++) {
        const hash = hashOf(tokenOf());
        const account = `${userId} ${hash}`;
        const data = { userId, digest, operation, use, hash, account };
        records.set(hash, { ...data, created: Date.now() });
      }
      await domain.chats.setAll('file-link', 'local:file-links', records);
      const read = service.page;
      const restore = patch(service, {
        async page(...args) {
          const found = await read(...args);
          await node.timers.promises.setTimeout(100);
          return found;
        },
      });
      const results = await Promise.all([linkOf(owner), linkOf(owner)]).finally(
        restore,
      );
      node.assert.strictEqual(results.filter(isRefused).length, 1);
      isCode(results.find(isRefused), 'files/limit');
      const last = results.find((item) => !isRefused(item));
      const again = ok(await service.link(client, last));
      node.assert.strictEqual(again.created, last.created);
      const page = ok(await service.links(client, { limit: 256 }));
      node.assert.strictEqual(page.links.length, 256);
      const after = page.next;
      const rest = ok(await service.links(client, { after, limit: 256 }));
      node.assert.strictEqual(rest.links.length, 256);
      ok(await service.unlink(client, { hash: last.hash }));
      ok(await linkOf(owner));
    });

    await t.test('A stale device cannot restore a removed link', async () => {
      const owner = await fresh();
      const { user, client, scope } = owner;
      const token = tokenOf();
      const { hash } = ok(await linkOf(owner, token));
      const remove = await kit.personalEntry(user, 'a', {
        type: 'remove',
        clear: 'f:1',
        prev: 1,
      });
      const args = { chat: scope, ops: [remove.text] };
      const { results } = ok(await domain.chats.append(client, args));
      node.assert.strictEqual(results[0].code, '');
      node.assert.strictEqual(await service.linkOf(token), null);
      ok(await service.unlink(client, { hash }));
      isCode(await linkOf(owner, token), 'files/missing');
      node.assert.strictEqual(await service.linkOf(token), null);
    });

    const { host, port } = application.server;
    const origin = `http://${host || '127.0.0.1'}:${port}`;

    await t.test('A token reads the file and its parts alone', async () => {
      const owner = await fresh();
      const token = tokenOf();
      ok(await linkOf(owner, token));
      const restore = patch(config.admission, { access: 'public' });
      const guest = await connectGuest(origin);
      try {
        await guest.load('files', 'globalstorage');
        const { files, globalstorage } = guest.api;
        const grant = await files.linked({ token, id: owner.manifest.digest });
        node.assert.strictEqual(grant.reference.digest, owner.manifest.digest);
        const read = (given) =>
          globalstorage.manifest({ token: given.token, ...given }).then(
            () => true,
            (error) => error.code,
          );
        node.assert.strictEqual(await read(grant), true);
        const part = await files.linked({ token, id: owner.chunk.digest });
        node.assert.strictEqual(await read(part), true);
        const refused = async (args) => {
          const error = await files.linked(args).then(
            () => null,
            (failure) => failure,
          );
          node.assert.strictEqual(error?.code, 'files/unknown');
        };
        const other = await fresh();
        await refused({ token, id: other.manifest.digest });
        await refused({ token: tokenOf(), id: owner.manifest.digest });
        await refused({ token: 'x', id: owner.manifest.digest });
        const theirs = tokenOf();
        ok(await linkOf(other, theirs));
        await refused({ token: theirs, id: owner.manifest.digest });
        ok(await service.unlink(owner.client, { hash: hashOf(token) }));
        await refused({ token, id: owner.manifest.digest });
        node.assert.notStrictEqual(await read(grant), true);
      } finally {
        guest.close();
        restore();
      }
      const closed = await connectGuest(origin);
      try {
        await closed.load('files');
        const shut = await closed.api.files
          .linked({ token, id: owner.manifest.digest })
          .then(
            () => null,
            (error) => error,
          );
        node.assert.strictEqual(shut?.code, 'auth/required');
      } finally {
        closed.close();
      }
    });

    await t.test('The rate comes before any read by a token', async () => {
      const owner = await fresh();
      const room = owner.manifest.digest;
      let reads = 0;
      const { recordOf } = service;
      const counted = async (hash) => {
        reads++;
        return recordOf.call(service, hash);
      };
      const restoreRead = patch(service, { recordOf: counted });
      const restoreRate = patch(config.chats, { rate: 4 });
      const guestOf = (source) => ({ source, on() {}, emit() {} });
      try {
        const reader = guestOf('10.0.33.250');
        const codes = [];
        for (let i = 0; i < 8; i++) {
          const args = { token: tokenOf(), id: room };
          codes.push((await service.linked(reader, args)).code);
        }
        const refused = ['files/unknown', 'chats/rate'];
        const expected = refused.flatMap((code) => Array(4).fill(code));
        node.assert.deepStrictEqual(codes, expected);
        node.assert.strictEqual(reads, 4);
        const viewer = guestOf('10.0.33.251');
        for (let i = 0; i < 8; i++) {
          const peer = `00000000-0000-4000-8000-00000000000${i}`;
          const args = { room, peer, token: tokenOf() };
          const joined = await domain.video.announce(viewer, args);
          node.assert.strictEqual(joined, null);
        }
        node.assert.strictEqual(reads, 8);
        const codeOf = async (source) => {
          const args = { token: tokenOf(), id: room };
          return (await service.linked(guestOf(source), args)).code;
        };
        for (let i = 1; i <= 4; i++) {
          node.assert.strictEqual(
            await codeOf(`2001:db8:33:1::${i}`),
            'files/unknown',
          );
        }
        const [near, far] = ['2001:db8:33:1::5', '2001:db8:33:2::1'];
        node.assert.strictEqual(await codeOf(near), 'chats/rate');
        node.assert.strictEqual(await codeOf(far), 'files/unknown');
      } finally {
        restoreRead();
        restoreRate();
      }
    });

    await t.test(
      'Readers without an account hold places by address',
      async () => {
        const owner = await fresh();
        const token = tokenOf();
        ok(await linkOf(owner, token));
        const restore = patch(config.blobs, { wait: 10 });
        const { account, address } = config.blobs;
        const readers = [];
        const readerOf = (source) => {
          const client = { source, on() {}, emit() {} };
          readers.push(client);
          return client;
        };
        const args = { token, id: owner.manifest.digest };
        const busy = async (client) => {
          const code = (await service.linked(client, args)).code;
          node.assert.strictEqual(code, 'blob/busy');
        };
        try {
          const take = async (reader) => {
            for (let i = 0; i < address; i++) {
              ok(await service.linked(reader, args));
            }
          };
          const first = readerOf('10.0.34.1');
          await take(first);
          await busy(first);
          await take(readerOf('2001:db8:34:1::1'));
          await busy(readerOf('2001:db8:34:1::2'));
          await take(readerOf('2001:db8:34:2::1'));
          for (let n = 4; n <= account / address; n++) {
            await take(readerOf(`10.0.34.${n}`));
          }
          await busy(readerOf('10.0.34.250'));
        } finally {
          for (const client of readers) {
            db.globalstorage.permissions.revokeClient(client);
          }
          restore();
        }
      },
    );

    await t.test('Erasing the entry takes its links away', async () => {
      const owner = await fresh();
      const { user, client, scope } = owner;
      const token = tokenOf();
      ok(await linkOf(owner, token));
      const next = await kit.personalEntry(user, 'a', {
        type: 'set',
        clear: 'f:1',
        prev: 1,
      });
      const live = await kit.liveOf([[next.header.name, 2]]);
      const point = await kit.personalEntry(user, 'a', {
        type: 'checkpoint',
        live,
        prev: 2,
      });
      const ops = [next.text, point.text];
      ok(await domain.chats.append(client, { chat: scope, ops }));
      await domain.personal.sweep(Date.now());
      ok(await service.recordOf(hashOf(token)));
      // The node erases the marked entry an hour later: here at once
      const { logOf } = domain.chats;
      const log = logOf(scope);
      const read = async (options) => {
        const page = await log.read(options);
        const erased = (item) => ({ ...item, erased: item.seq === 1 });
        return { ...page, entries: page.entries.map(erased) };
      };
      const restore = patch(domain.chats, {
        logOf: (name) => (name === scope ? { read } : logOf(name)),
      });
      try {
        await domain.personal.sweep(Date.now() + 2 * 3600000);
      } finally {
        restore();
      }
      node.assert.strictEqual(await service.recordOf(hashOf(token)), null);
      const left = ok(await service.links(client, {}));
      node.assert.strictEqual(left.links.length, 0);
      const found = await service.found(token, owner.manifest.digest);
      node.assert.strictEqual(found, null);
    });
  },
});
