({
  name: 'Personal list test',
  options: {},

  async run(t) {
    const root = process.cwd();
    const open = (file) => {
      const path = node.path.join(root, file);
      return node.module.createRequire(path)(path);
    };
    const { createKit } = open('test/fixtures/multi-device/chats-kit.js');
    const { patch } = open('test/fixtures/multi-device/session-client.js');
    const isRefused = (value) => value instanceof DomainError;
    const kit = await createKit({ domain, network: '10.0.32', isRefused });
    const service = domain.personal;
    const { storage } = db.globalstorage;

    const ok = (value) => {
      node.assert.ok(!isRefused(value), `${value?.code} ${value?.cause}`);
      return value;
    };
    const isCode = (value, code) => {
      node.assert.ok(isRefused(value), `${code} expected`);
      node.assert.strictEqual(value.code, code);
    };

    let count = 0;
    const fresh = async () => {
      const user = await kit.user(`personal-${++count}`);
      await kit.add(user, 's', 'storage');
      const client = await kit.login(user, 'a');
      const scope = `personal:${user.userId}`;
      return { user, client, scope };
    };
    const entry = (user, fields, label = 'a') =>
      kit.personalEntry(user, label, fields);
    const append = async (client, scope, made) => {
      const ops = made.map((item) => item.text);
      return domain.chats.append(client, { chat: scope, ops });
    };
    const codes = (done) => done.results.map((item) => item.code);
    const seqs = (done) => done.results.map((item) => item.seq);
    const indexOf = async (client, args = {}) => {
      const page = ok(await service.index(client, args));
      return { ...page, map: new Map(page.names) };
    };

    await t.test('Only the account writes and reads its list', async () => {
      const { user, client, scope } = await fresh();
      const other = await fresh();
      const set = await entry(user, { type: 'set', clear: 'note:a', prev: 0 });
      isCode(await append(other.client, scope, [set]), 'chats/forbidden');
      const storageDevice = await kit.login(user, 's');
      isCode(await append(storageDevice, scope, [set]), 'auth/denied');
      const done = ok(await append(client, scope, [set]));
      node.assert.deepStrictEqual(codes(done), ['']);
      const read = ok(await domain.chats.read(storageDevice, { chat: scope }));
      node.assert.strictEqual(read.entries.at(-1).content.op, set.text);
      const index = await indexOf(storageDevice);
      node.assert.strictEqual(index.map.get(set.header.name), 1);
      node.assert.strictEqual(index.head.chat, scope);
      node.assert.strictEqual((await indexOf(other.client)).names.length, 0);
      const chat = { chat: scope };
      isCode(await domain.chats.read(other.client, chat), 'chats/forbidden');
      const theirs = `personal:${other.user.userId}`;
      const foreign = await entry(user, { type: 'set', clear: 'x:y', prev: 0 });
      const wrong = ok(await append(other.client, theirs, [foreign]));
      node.assert.deepStrictEqual(codes(wrong), ['entry/scope']);
    });

    await t.test('A write names the living entry of its name', async () => {
      const { user, client, scope } = await fresh();
      const first = await entry(user, { type: 'set', clear: 'n:1', prev: 0 });
      const { name } = first.header;
      ok(await append(client, scope, [first]));
      const stale = await entry(user, { type: 'set', clear: 'n:1', prev: 0 });
      const again = ok(await append(client, scope, [stale]));
      node.assert.deepStrictEqual(codes(again), ['entry/prior']);
      const next = await entry(user, { type: 'set', clear: 'n:1', prev: 1 });
      const gone = await entry(user, { type: 'remove', clear: 'n:1', prev: 2 });
      const done = ok(await append(client, scope, [next, gone]));
      node.assert.deepStrictEqual(seqs(done), [2, 3]);
      node.assert.strictEqual((await indexOf(client)).map.has(name), false);
      const back = await entry(user, { type: 'set', clear: 'n:1', prev: 0 });
      ok(await append(client, scope, [back]));
      node.assert.strictEqual((await indexOf(client)).map.get(name), 4);
      const old = await entry(user, { type: 'set', clear: 'n:2', prev: 0 });
      await user.rotate();
      await kit.publish(user);
      const late = ok(await append(client, scope, [old]));
      node.assert.deepStrictEqual(codes(late), ['entry/key']);
      const ahead = await entry(user, {
        type: 'set',
        clear: 'n:2',
        prev: 0,
        number: user.state().number + 1,
      });
      const early = ok(await append(client, scope, [ahead]));
      node.assert.deepStrictEqual(codes(early), ['entry/key']);
    });

    await t.test('A checkpoint is taken at the head before it', async () => {
      const { user, client, scope } = await fresh();
      const set = await entry(user, { type: 'set', clear: 'c:1', prev: 0 });
      const live = await kit.liveOf([[set.header.name, 1]]);
      const point = await entry(user, { type: 'checkpoint', live, prev: 1 });
      const done = ok(await append(client, scope, [set, point]));
      node.assert.deepStrictEqual(seqs(done), [1, 2]);
      node.assert.strictEqual((await indexOf(client)).checkpoint, 2);
      const late = await entry(user, { type: 'checkpoint', live, prev: 1 });
      const refused = ok(await append(client, scope, [late]));
      node.assert.deepStrictEqual(codes(refused), ['entry/prior']);
      const timely = await entry(user, { type: 'checkpoint', live, prev: 2 });
      ok(await append(client, scope, [timely]));
      node.assert.strictEqual((await indexOf(client)).checkpoint, 3);
    });

    await t.test('The index pages by name and reads with paths', async () => {
      const { user, client, scope } = await fresh();
      const made = [];
      for (let i = 0; i < 5; i++) {
        made.push(await entry(user, { type: 'set', clear: `p:${i}`, prev: 0 }));
      }
      ok(await append(client, scope, made));
      const first = await indexOf(client, { limit: 3 });
      node.assert.strictEqual(first.names.length, 3);
      const rest = await indexOf(client, { after: first.next });
      node.assert.strictEqual(rest.next, null);
      const all = [...first.names, ...rest.names].map(([name]) => name);
      const sorted = made.map((item) => item.header.name).sort();
      node.assert.deepStrictEqual(all, sorted);
      isCode(await service.index(client, { limit: 257 }), 'chats/invalid');
      const asked = [made[1].header.name, made[3].header.name];
      const absent = (await entry(user, { type: 'set', clear: 'q:0', prev: 0 }))
        .header.name;
      const read = ok(
        await service.read(client, { names: [...asked, absent] }),
      );
      const found = read.entries.map((item) => item.seq);
      node.assert.ok(found.includes(2) && found.includes(4));
      node.assert.ok(!found.includes(1));
      node.assert.strictEqual(read.head.seq, 5);
      const many = Array.from({ length: 65 }, () => absent);
      isCode(await service.read(client, { names: many }), 'chats/size');
    });

    await t.test('Entries no longer living go after a checkpoint', async () => {
      const { user, client, scope } = await fresh();
      const bytes = node.crypto.randomBytes(64);
      const digest = node.crypto.hash('sha256', bytes);
      const namespace = 'files';
      const draft = await storage.binary.open({ namespace, size: 64 });
      await draft.write(bytes, 0);
      const binary = await draft.seal();
      await draft.close();
      const a1 = await entry(user, {
        type: 'set',
        clear: 'a:1',
        prev: 0,
        blobs: [digest],
      });
      await domain.blobs.stage(scope, a1.opId, binary, user.userId);
      const blobs = [digest];
      const fields = { type: 'set', clear: 'w:1', prev: 0, blobs, parts: 2 };
      const wrong = await entry(user, fields);
      await domain.blobs.stage(scope, wrong.opId, binary, user.userId);
      const refused = ok(await append(client, scope, [wrong]));
      node.assert.deepStrictEqual(codes(refused), ['entry/blobs']);
      const a2 = await entry(user, { type: 'set', clear: 'a:1', prev: 1 });
      const b1 = await entry(user, { type: 'set', clear: 'b:1', prev: 0 });
      const b2 = await entry(user, { type: 'remove', clear: 'b:1', prev: 3 });
      const done = ok(await append(client, scope, [a1, a2, b1, b2]));
      node.assert.deepStrictEqual(codes(done), ['', '', '', '']);
      const live = await kit.liveOf([[a2.header.name, 2]]);
      const point = await entry(user, { type: 'checkpoint', live, prev: 4 });
      ok(await append(client, scope, [point]));
      const log = domain.chats.logOf(scope);
      const erased = async () => {
        const page = await log.read({ limit: 16 });
        const gone = page.entries.filter((item) => item.erased);
        return Array.from(gone, (item) => item.seq);
      };
      const marked = async () => {
        const seqs = [];
        const { seq: last } = await log.head();
        for (let seq = 1; seq <= last; seq++) {
          const until = await log.restoreUntil(seq);
          if (until !== null) seqs.push(seq);
        }
        return seqs;
      };
      // The node erases a marked entry an hour later: here it shows the
      // entries erased at once
      const { logOf } = domain.chats;
      const erasing = (gone) => ({
        read: async (options) => {
          const page = await log.read(options);
          const shown = (item) => ({
            ...item,
            erased: gone.includes(item.seq),
          });
          return { ...page, entries: page.entries.map(shown) };
        },
      });
      const later = async (gone) => {
        const list = erasing(gone);
        const restore = patch(domain.chats, {
          logOf: (name) => (name === scope ? list : logOf(name)),
        });
        try {
          await service.sweep(Date.now() + 2 * 3600000);
        } finally {
          restore();
        }
      };
      const now = Date.now();
      await service.sweep(now);
      node.assert.deepStrictEqual(await erased(), []);
      node.assert.deepStrictEqual(await marked(), [1, 3, 4]);
      const { due } = await service.sweepOf(scope);
      node.assert.ok(due > now, 'The node erases them an hour later');
      await later([1, 3, 4]);
      const where = { operation: a1.opId };
      const query = { entity: 'blob-ref', scope, where, limit: 16 };
      node.assert.strictEqual((await storage.query(query)).items.length, 0);
      const c1 = await entry(user, { type: 'set', clear: 'c:1', prev: 0 });
      const again = await entry(user, { type: 'checkpoint', live, prev: 6 });
      ok(await append(client, scope, [c1, again]));
      await service.sweep(Date.now());
      node.assert.deepStrictEqual(await marked(), [1, 3, 4, 5]);
      await later([1, 3, 4, 5]);
      const read = ok(await domain.chats.read(client, { chat: scope }));
      node.assert.strictEqual(read.head.seq, 7);
      const dead = { entity: 'personal-dead', scope, limit: 16 };
      node.assert.strictEqual((await storage.query(dead)).items.length, 0);
    });

    await t.test('The index follows the list after a crash', async () => {
      const { user, client, scope } = await fresh();
      const one = await entry(user, { type: 'set', clear: 'r:1', prev: 0 });
      const two = await entry(user, { type: 'set', clear: 'r:2', prev: 0 });
      ok(await append(client, scope, [one, two]));
      const gone = await entry(user, { type: 'remove', clear: 'r:1', prev: 1 });
      ok(await append(client, scope, [gone]));
      const before = await indexOf(client);
      const { products } = db.globalstorage;
      const local = { sync: 'local' };
      await products.set('chat-meta', scope, scope, { applied: 0 }, local);
      await domain.chats.drop('personal-name', scope, two.header.name);
      const name = one.header.name;
      const data = { name, seq: 1 };
      await products.set('personal-name', scope, name, data, local);
      const after = await indexOf(client);
      node.assert.deepStrictEqual(after.names, before.names);
    });

    await t.test('The sessions of the account hear the head', async () => {
      const { user, client, scope } = await fresh();
      const other = await fresh();
      ok(await domain.chats.subscribe(client));
      ok(await domain.chats.subscribe(other.client));
      const set = await entry(user, { type: 'set', clear: 'h:1', prev: 0 });
      ok(await append(client, scope, [set]));
      const heard = (one) =>
        one.events.filter(
          (item) => item.name === 'chats/head' && item.data.chat === scope,
        );
      node.assert.strictEqual(heard(client).length, 1);
      node.assert.strictEqual(heard(client)[0].data.seq, 1);
      node.assert.strictEqual(heard(other.client).length, 0);
    });

    for (const client of kit.clients) client.close();
  },
});
