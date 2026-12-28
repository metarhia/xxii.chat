({
  name: 'Chat lists test',
  options: {},

  async run(t) {
    const open = node.module.createRequire(`${process.cwd()}/`);
    const { createKit } = open('./test/fixtures/multi-device/chats-kit.js');
    const { patch } = open('./test/fixtures/multi-device/session-client.js');
    const isRefused = (value) => value instanceof DomainError;
    const kit = await createKit({ domain, network: '10.0.7', isRefused });
    const { ok, isCode } = kit;
    const { write, seal, message, keysFor, randomId } = kit;

    const append = (client, chat, ops) =>
      domain.chats.append(client, { chat, ops });
    const outcomes = async (client, chat, ops) => {
      const reply = ok(await append(client, chat, ops));
      return reply.results.map((item) => item.code || item.status);
    };
    const one = async (client, chat, text) => {
      const reply = ok(await append(client, chat, [text]));
      return reply.results[0];
    };
    const codes = (actual, expected) => {
      node.assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected));
    };

    const alice = await kit.user('chats-alice');
    const bob = await kit.user('chats-bob');
    const eve = await kit.user('chats-eve');
    const founder = await kit.user('chats-founder');
    const opened = await kit.found(founder, 'a', { mode: 'open' });
    const general = opened.scope;
    ok(await append(await kit.login(founder, 'a'), general, [opened.text]));
    const say = (user, content, fields = {}) =>
      write(user, 'a', {
        scope: general,
        type: 'message',
        body: message(content),
        ...fields,
      });
    const change = (user, type, target, body, scope = general) =>
      write(user, 'a', { scope, type, target, body });

    await t.test('A repeated text is a duplicate without a check', async () => {
      const client = await kit.login(alice, 'a');
      const opId = randomId();
      const text = await say(alice, 'first', { opId });
      const stored = await one(client, general, text);
      node.assert.strictEqual(stored.status, 'stored');
      const library = domain.chats.library();
      const verifyListEntry = () => {
        throw new Error('The signature was checked');
      };
      const entry = { ...library.entry, verifyListEntry };
      const restore = patch(domain.chats, {
        library: () => ({ ...library, entry }),
      });
      try {
        const again = await one(client, general, text);
        node.assert.strictEqual(again.status, 'duplicate');
        node.assert.strictEqual(again.seq, stored.seq);
      } finally {
        restore();
      }
      const other = await say(alice, 'second', { opId });
      const conflict = await one(client, general, other);
      node.assert.strictEqual(conflict.code, 'chats/conflict');
    });

    await t.test('The stored text wins even later in a batch', async () => {
      const client = await kit.login(alice, 'a');
      const opId = randomId();
      const first = await say(alice, 'original', { opId });
      const next = await say(alice, 'changed', { opId });
      const ops = [first, next, first];
      codes(await outcomes(client, general, ops), [
        'stored',
        'chats/conflict',
        'duplicate',
      ]);
      codes(await outcomes(client, general, [next, first]), [
        'chats/conflict',
        'duplicate',
      ]);
      const { logOf } = domain.chats;
      let lookups = 0;
      const restore = patch(domain.chats, {
        logOf(scope) {
          const log = logOf(scope);
          const find = log.find.bind(log);
          log.find = async (id) => {
            const entry = await find(id);
            if (++lookups === 1) return entry;
            return { ...entry, erased: true };
          };
          return log;
        },
      });
      const { products } = db.globalstorage;
      const { read } = products;
      const named = patch(products, {
        read: async (id, options) => {
          if (id !== opId || options.entity !== 'chat-state') {
            return read.call(products, id, options);
          }
          return { data: { userId: alice.userId } };
        },
      });
      try {
        codes(await outcomes(client, general, ops), [
          'duplicate',
          'duplicate',
          'duplicate',
        ]);
        const taken = await say(bob, 'taken', { opId });
        const guest = await kit.login(bob, 'a');
        codes(await outcomes(guest, general, [taken]), ['chats/conflict']);
      } finally {
        named();
        restore();
      }
    });

    await t.test('Any writer relays a text of another author', async () => {
      const client = await kit.login(bob, 'a');
      const text = await say(alice, 'relayed');
      const stored = await one(client, general, text);
      node.assert.strictEqual(stored.status, 'stored');
      const page = ok(
        await domain.chats.find(client, {
          chat: general,
          ops: [kit.entry.readEntry(text).header.opId],
        }),
      );
      const found = page.entries.find((item) => item.seq === stored.seq);
      node.assert.strictEqual(found.content.op, text);
    });

    await t.test('An author not kept in memory is loaded', async () => {
      const client = await kit.login(alice, 'a');
      domain.accounts.records.delete(alice.userId);
      const stored = await one(client, general, await say(alice, 'loaded'));
      node.assert.strictEqual(stored.status, 'stored');
    });

    await t.test('A text of a removed device is refused', async () => {
      const user = await kit.user('chats-removed');
      await kit.add(user, 'b');
      const early = await write(user, 'b', {
        scope: general,
        type: 'message',
        body: message('before'),
      });
      await kit.remove(user, 'b');
      const client = await kit.login(user, 'a');
      const refused = await one(client, general, early);
      node.assert.strictEqual(refused.code, 'entry/denied');
    });

    await t.test('Pages: newest, ranges and limits', async () => {
      const client = await kit.login(alice, 'a');
      const texts = [];
      for (let i = 0; i < 3; i++) texts.push(await say(alice, `page ${i}`));
      ok(await append(client, general, texts));
      const newest = ok(await domain.chats.read(client, { chat: general }));
      const { seq } = newest.head;
      node.assert.ok(newest.entries.some((item) => item.seq === seq));
      const before = ok(
        await domain.chats.read(client, {
          chat: general,
          before: seq,
          limit: 1,
        }),
      );
      node.assert.ok(before.entries.some((item) => item.seq === seq - 1));
      for (const args of [
        { before: seq, after: 1 },
        { limit: 129 },
        { limit: 0 },
        { before: 0 },
      ]) {
        const read = await domain.chats.read(client, {
          chat: general,
          ...args,
        });
        isCode(read, 'chats/invalid');
      }
    });

    await t.test('Edits, ends and deletions follow their authors', async () => {
      const own = await kit.login(alice, 'a');
      const other = await kit.login(bob, 'a');
      const opId = randomId();
      ok(await append(own, general, [await say(alice, 'mine', { opId })]));
      const edit = { content: 'edited', edited: 1 };
      const foreign = await change(bob, 'edit', opId, edit);
      node.assert.strictEqual(
        (await one(other, general, foreign)).code,
        'entry/denied',
      );
      const mine = await change(alice, 'edit', opId, edit);
      node.assert.strictEqual((await one(own, general, mine)).status, 'stored');
      const deleted = await change(alice, 'delete', opId, { at: 1 });
      node.assert.strictEqual(
        (await one(own, general, deleted)).status,
        'stored',
      );
      const late = await change(alice, 'edit', opId, { ...edit, edited: 2 });
      node.assert.strictEqual(
        (await one(own, general, late)).code,
        'entry/deleted',
      );
      const stranger = await change(bob, 'restore', opId, { at: 2 });
      node.assert.strictEqual(
        (await one(other, general, stranger)).code,
        'entry/denied',
      );
      const restore = await change(alice, 'restore', opId, { at: 2 });
      const result = await one(own, general, restore);
      node.assert.strictEqual(result.code || result.status, 'stored');
    });

    await t.test(
      'Delete and restore include every changed choice',
      async () => {
        const client = await kit.login(alice, 'a');
        const target = randomId();
        const base = await say(alice, 'my poll', { opId: target });
        const react = (name) =>
          change(alice, 'react', target, {
            reactions: [name],
          });
        const vote = (label) =>
          change(alice, 'vote', target, {
            choices: [{ label, occurrence: 1 }],
          });
        const batch = async (...ops) => {
          const result = ok(
            await append(client, general, await Promise.all(ops)),
          );
          const positions = [];
          for (const item of result.results) {
            node.assert.strictEqual(item.code || item.status, 'stored');
            positions.push(item.seq);
          }
          return positions;
        };
        const [first, up, left, other] = await batch(
          base,
          react('up'),
          vote('left'),
          say(alice, 'unrelated'),
        );
        const { products } = db.globalstorage;
        const { set } = products;
        const undo = patch(products, {
          async set(entity, scope, id, ...rest) {
            if (entity === 'chat-state' && id === target) {
              throw new Error('Stopped after indexing the changes');
            }
            return set(entity, scope, id, ...rest);
          },
        });
        const replaced = await Promise.all([vote('right'), react('down')]);
        try {
          isCode(await append(client, general, replaced), 'chats/invalid');
        } finally {
          undo();
        }
        const view = await domain.chats.state(client, {
          chat: general,
          targets: [target],
        });
        const [state] = ok(view).states;
        const right = state.vote[alice.userId];
        const down = state.react[alice.userId];
        node.assert.ok(right > other && down > right);
        codes(await outcomes(client, general, replaced), [
          'duplicate',
          'duplicate',
        ]);
        const stored = await products.data('chat-state', general, target);
        node.assert.strictEqual(Object.hasOwn(stored, 'past'), false);
        const log = domain.chats.logOf(general);
        const marked = async (positions, expected) => {
          for (const seq of positions) {
            const until = await log.restoreUntil(seq);
            node.assert.strictEqual(until !== null, expected, String(seq));
          }
          node.assert.strictEqual(await log.restoreUntil(other), null);
        };
        const remove = (at) => change(alice, 'delete', target, { at });
        const restore = (at) => change(alice, 'restore', target, { at });
        const all = [first, up, left, right, down];
        await batch(remove(1));
        await marked(all, true);
        const [, last] = await batch(restore(2), vote('again'));
        all.push(last);
        await marked(all, false);
        await batch(remove(3), restore(4));
        await marked(all, false);
        await batch(remove(5));
        await marked(all, true);
      },
    );

    await t.test('A retried change of a gone target is deleted', async () => {
      const own = await kit.login(alice, 'a');
      const other = await kit.login(bob, 'a');
      const opId = randomId();
      ok(await append(own, general, [await say(alice, 'liked', { opId })]));
      const react = { reactions: ['up'] };
      const reactId = randomId();
      const reaction = await write(bob, 'a', {
        scope: general,
        type: 'react',
        target: opId,
        body: react,
        opId: reactId,
      });
      node.assert.strictEqual(
        (await one(other, general, reaction)).status,
        'stored',
      );
      const deleted = await change(alice, 'delete', opId, { at: 1 });
      ok(await append(own, general, [deleted]));
      node.assert.strictEqual(
        (await one(other, general, reaction)).status,
        'duplicate',
      );
      const { logOf } = domain.chats;
      const gone = new Set([opId, reactId]);
      const restore = patch(domain.chats, {
        logOf(scope) {
          const log = logOf(scope);
          const find = log.find.bind(log);
          log.find = async (id) => {
            const entry = await find(id);
            return entry && gone.has(id) ? { ...entry, erased: true } : entry;
          };
          return log;
        },
      });
      try {
        node.assert.strictEqual(
          (await one(other, general, reaction)).code,
          'entry/deleted',
        );
        const guest = await kit.login(founder, 'a');
        const reused = await say(founder, 'reused', { opId: reactId });
        codes(await outcomes(guest, general, [reused]), ['chats/conflict']);
      } finally {
        restore();
      }
    });

    await t.test(
      'A restore is late in the last minute of the hour',
      async () => {
        const client = await kit.login(alice, 'a');
        const opId = randomId();
        ok(await append(client, general, [await say(alice, 'late', { opId })]));
        ok(
          await append(client, general, [
            await change(alice, 'delete', opId, { at: 1 }),
          ]),
        );
        const restore = patch(domain.chats, { restorable: () => false });
        try {
          const late = await change(alice, 'restore', opId, { at: 2 });
          node.assert.strictEqual(
            (await one(client, general, late)).code,
            'entry/late',
          );
        } finally {
          restore();
        }
      },
    );

    await t.test(
      'A call card names its call; ended or deleted is gone',
      async () => {
        const client = await kit.login(alice, 'a');
        const card = (opId, call) =>
          write(alice, 'a', {
            scope: general,
            type: 'call',
            opId,
            body: { call, title: 'Call', nick: 'tester', timestamp: 1 },
          });
        const wrong = await card(randomId(), randomId());
        node.assert.strictEqual(
          (await one(client, general, wrong)).code,
          'entry/call',
        );
        const ended = randomId();
        ok(await append(client, general, [await card(ended, ended)]));
        node.assert.strictEqual(
          await domain.chats.card(general, ended, alice.userId),
          true,
        );
        node.assert.strictEqual(
          await domain.chats.card(general, ended, bob.userId),
          false,
        );
        ok(
          await append(client, general, [
            await change(alice, 'end', ended, { at: 2 }),
          ]),
        );
        node.assert.strictEqual(
          await domain.chats.card(general, ended, alice.userId),
          false,
        );
        const gone = randomId();
        ok(await append(client, general, [await card(gone, gone)]));
        ok(
          await append(client, general, [
            await change(alice, 'delete', gone, { at: 2 }),
          ]),
        );
        node.assert.strictEqual(
          await domain.chats.card(general, gone, alice.userId),
          false,
        );
      },
    );

    await t.test('Pins come in pages without deleted messages', async () => {
      const client = await kit.login(alice, 'a');
      const kept = randomId();
      const dropped = randomId();
      ok(
        await append(client, general, [
          await say(alice, 'kept pin', { opId: kept }),
          await say(alice, 'dropped pin', { opId: dropped }),
        ]),
      );
      ok(
        await append(client, general, [
          await change(alice, 'pin', kept, { at: 1 }),
          await change(alice, 'pin', dropped, { at: 1 }),
          await change(alice, 'delete', dropped, { at: 1 }),
        ]),
      );
      const pins = ok(await domain.chats.pins(client, { chat: general }));
      const targets = pins.states.map((state) => state.target);
      node.assert.ok(targets.includes(kept));
      node.assert.ok(!targets.includes(dropped));
    });

    await t.test(
      'Effects come back after a crash before the commit',
      async () => {
        const client = await kit.login(alice, 'a');
        const opId = randomId();
        ok(
          await append(client, general, [await say(alice, 'crash', { opId })]),
        );
        const failing = async () => {
          throw new Error('Crash before commit');
        };
        const restore = patch(domain.chats, { commit: failing });
        try {
          const edit = await change(alice, 'edit', opId, {
            content: 'after crash',
            edited: 1,
          });
          isCode(await append(client, general, [edit]), 'chats/invalid');
        } finally {
          restore();
        }
        const state = ok(
          await domain.chats.state(client, {
            chat: general,
            targets: [opId],
          }),
        );
        node.assert.strictEqual(state.states[0].edits.length, 1);
      },
    );

    // The K4 walk runs after the event; its marker goes when it is done
    const walked = async (user) => {
      for (let i = 0; i < 200; i++) {
        if (!domain.accounts.markers.has(user.userId)) return;
        await node.timers.promises.setTimeout(10);
      }
      throw new Error('The walk of the new number did not end');
    };
    const sealed = (user, scope, key, content, fields = {}) =>
      seal(user, 'a', key, {
        scope,
        type: 'message',
        body: message(content),
        ...fields,
      });

    await t.test('A keys entry names each member at its number', async () => {
      const left = await kit.user('chats-k1-left');
      const right = await kit.user('chats-k1-right');
      const eve = await kit.user('chats-k1-eve');
      const { scope, clients } = await kit.direct(left, right);
      const [client] = clients;
      const only = await keysFor(left, 'a', scope, [left]);
      node.assert.strictEqual(
        (await one(client, scope, only.text)).code,
        'keys/members',
      );
      const extra = await keysFor(left, 'a', scope, [left, right, eve]);
      node.assert.strictEqual(
        (await one(client, scope, extra.text)).code,
        'keys/members',
      );
      const old = await keysFor(left, 'a', scope, [left, right]);
      await kit.add(right, 'b');
      await kit.remove(right, 'b');
      await walked(right);
      node.assert.strictEqual(
        (await one(client, scope, old.text)).code,
        'keys/members',
      );
      const made = await keysFor(left, 'a', scope, [left, right]);
      node.assert.strictEqual(
        (await one(client, scope, made.text)).status,
        'stored',
      );
      const hint = ok(await domain.chats.keys(client, { chat: scope }));
      node.assert.strictEqual(hint.key.commit, made.body.commit);
      node.assert.strictEqual(hint.key.author, left.userId);
      node.assert.strictEqual(hint.key.stale, false);
      const numbers = Object.fromEntries(
        hint.members.map(([userId, number]) => [userId, number]),
      );
      node.assert.strictEqual(numbers[right.userId], right.state().number);
      node.assert.strictEqual(hint.next, '');
      const found = ok(
        await domain.chats.find(client, {
          chat: scope,
          commits: [made.body.commit],
        }),
      );
      const isKeys = (item) => item.content?.op === made.text;
      node.assert.ok(found.entries.some(isKeys));
      isCode(
        await domain.chats.find(client, { chat: scope, commits: ['x'] }),
        'chats/invalid',
      );
    });

    // One read parses a whole file of the list: up to 15 large entries
    await t.test('Reads of a page do not overlap', async () => {
      const { chats } = domain;
      const { headItem, logOf } = chats;
      let active = 0;
      let most = 0;
      let count = 0;
      const alone = async (read) => {
        count++;
        most = Math.max(most, ++active);
        try {
          await metarhia.metautil.delay(1);
          return await read();
        } finally {
          active--;
        }
      };
      const check = (calls) => {
        node.assert.ok(count >= calls, `${count} reads`);
        node.assert.strictEqual(most, 1);
        most = 0;
        count = 0;
      };
      const reader = await kit.user('chats-reads');
      const client = await kit.login(reader, 'a');
      const scopes = [];
      for (let i = 0; i < 3; i++) {
        const { scope, text } = await kit.found(reader, 'a', { mode: 'open' });
        ok(await append(client, scope, [text]));
        scopes.push(scope);
      }
      try {
        chats.headItem = (...args) => alone(() => headItem(...args));
        const { items } = ok(await chats.heads(client, {}));
        const found = Array.from(items, ({ chat }) => chat);
        const expected = scopes.toSorted();
        codes(found.toSorted(), expected);
        check(3);
        chats.logOf = (scope) => {
          const log = logOf(scope);
          const find = (id) => alone(() => log.find(id));
          return new Proxy(log, {
            get(target, name) {
              if (name === 'find') return find;
              const value = target[name];
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
        };
        const texts = [];
        for (const word of ['one', 'two', 'three']) {
          texts.push(await say(reader, word));
        }
        const stored = ['stored', 'stored', 'stored'];
        codes(await outcomes(client, general, texts), stored);
        check(3);
      } finally {
        Object.assign(chats, { headItem, logOf });
      }
    });

    await t.test('A find without arguments is refused quietly', async () => {
      const client = await kit.login(alice, 'a');
      const faults = [];
      const restore = patch(console, { error: (error) => faults.push(error) });
      try {
        isCode(await domain.chats.find(client, null), 'chats/invalid');
      } finally {
        restore();
      }
      node.assert.deepStrictEqual(faults, []);
    });

    await t.test('Direct keys coexist until broken or rotated', async () => {
      const left = await kit.user('chats-k2-left');
      const right = await kit.user('chats-k2-right');
      const { scope, clients } = await kit.direct(left, right);
      const [own, peer] = clients;
      const both = [left, right];
      const first = await keysFor(left, 'a', scope, both);
      node.assert.strictEqual(
        (await one(own, scope, first.text)).status,
        'stored',
      );
      const second = await keysFor(left, 'a', scope, both);
      const a = await sealed(left, scope, first.key, 'one');
      const b = await sealed(left, scope, second.key, 'two');
      codes(await outcomes(own, scope, [second.text, a, b]), [
        'stored',
        'stored',
        'stored',
      ]);
      const hint = async () =>
        ok(await domain.chats.keys(own, { chat: scope }));
      const smaller = (...made) =>
        made.map((item) => item.key.commit).sort()[0];
      node.assert.strictEqual(
        (await hint()).key.commit,
        smaller(first, second),
      );
      const selfBroken = await keysFor(
        left,
        'a',
        scope,
        both,
        first.body.commit,
      );
      node.assert.strictEqual(
        (await one(own, scope, selfBroken.text)).code,
        'keys/fresh',
      );
      const broken = await keysFor(right, 'a', scope, both, first.body.commit);
      node.assert.strictEqual(
        (await one(peer, scope, broken.text)).status,
        'stored',
      );
      const back = await keysFor(left, 'a', scope, both, broken.body.commit);
      node.assert.strictEqual(
        (await one(own, scope, back.text)).status,
        'stored',
      );
      const again = await keysFor(right, 'a', scope, both, back.body.commit);
      node.assert.strictEqual(
        (await one(peer, scope, again.text)).code,
        'keys/fresh',
      );
      const old = await sealed(left, scope, first.key, 'old key');
      node.assert.strictEqual((await one(own, scope, old)).code, 'entry/key');
      node.assert.strictEqual((await hint()).key.commit, smaller(second, back));
      const good = await sealed(left, scope, second.key, 'still fresh');
      node.assert.strictEqual((await one(peer, scope, good)).status, 'stored');
      const newest = await sealed(right, scope, back.key, 'newest key');
      node.assert.strictEqual(
        (await one(peer, scope, newest)).status,
        'stored',
      );
    });

    await t.test(
      'A new number makes the key stale, also after a crash',
      async () => {
        const left = await kit.user('chats-k4-left');
        const right = await kit.user('chats-k4-right');
        const { scope, clients } = await kit.direct(left, right);
        const [client] = clients;
        const first = await keysFor(left, 'a', scope, [left, right]);
        const before = await sealed(left, scope, first.key, 'before');
        const stored = await outcomes(client, scope, [first.text, before]);
        node.assert.deepStrictEqual(stored, ['stored', 'stored']);
        await kit.add(right, 'b');
        await kit.remove(right, 'b');
        await walked(right);
        const after = await sealed(left, scope, first.key, 'after');
        codes(await outcomes(client, scope, [after]), ['entry/key']);
        codes(await outcomes(client, scope, [before]), ['duplicate']);
        const hint = ok(await domain.chats.keys(client, { chat: scope }));
        node.assert.strictEqual(hint.key.stale, true);
        const second = await keysFor(left, 'a', scope, [left, right]);
        const again = await sealed(left, scope, second.key, 'again');
        const both = await outcomes(client, scope, [second.text, again]);
        node.assert.deepStrictEqual(both, ['stored', 'stored']);

        // A marker without its event: the key holds again at start-up
        const { number } = right.state();
        await domain.accounts.mark(right.userId, number + 1);
        const marked = await sealed(left, scope, second.key, 'marked');
        codes(await outcomes(client, scope, [marked]), ['entry/key']);
        domain.accounts.markers.delete(right.userId);
        await domain.accounts.begin();
        node.assert.strictEqual(
          domain.accounts.markers.has(right.userId),
          false,
        );
        const kept = await sealed(left, scope, second.key, 'kept');
        codes(await outcomes(client, scope, [kept]), ['stored']);

        // An event without its walk: start-up walks the lists
        await right.add('c');
        await right.remove('c');
        const record = await domain.accounts.recordOf(right.userId);
        const events = right.texts().slice(record.seq);
        const restore = patch(domain.accounts, { walk: () => {} });
        try {
          const peer = clients[1];
          const { userId } = right;
          ok(await domain.accounts.append(peer, { userId, events }));
        } finally {
          restore();
        }
        node.assert.ok(domain.accounts.markers.has(right.userId));
        domain.accounts.markers.delete(right.userId);
        await domain.accounts.begin();
        await walked(right);
        const late = await sealed(left, scope, second.key, 'late');
        codes(await outcomes(client, scope, [late]), ['entry/key']);
      },
    );

    await t.test(
      'Direct cards keep every sealed end for the reader',
      async () => {
        const left = await kit.user('cards-left');
        const right = await kit.user('cards-right');
        const { scope, clients } = await kit.direct(left, right);
        const [own] = clients;
        const keys = await keysFor(left, 'a', scope, [left, right]);
        const target = randomId();
        const body = { call: target, timestamp: 1, nick: '', title: '' };
        const card = await seal(left, 'a', keys.key, {
          scope,
          type: 'call',
          opId: target,
          body,
        });
        const change = (type, at, id = target) =>
          seal(left, 'a', keys.key, { scope, type, target: id, body: { at } });
        const first = await change('end', 3);
        const second = await change('end', 2);
        codes(await outcomes(own, scope, [keys.text, card, first, second]), [
          'stored',
          'stored',
          'stored',
          'stored',
        ]);
        const page = ok(
          await domain.chats.state(own, { chat: scope, targets: [target] }),
        );
        codes(page.states[0].ends, [3, 4]);
        codes(
          page.extra.filter((item) => item.content).map((item) => item.seq),
          [3, 4],
        );
        const missing = await change('delete', 1, randomId());
        const deletion = await change('delete', 2);
        const restore = await change('restore', 3);
        codes(await outcomes(own, scope, [missing, deletion, restore]), [
          'entry/target',
          'stored',
          'stored',
        ]);
      },
    );

    await t.test('Nobody deletes the other side in a direct chat', async () => {
      const admin = await kit.nodeAdmin();
      const peer = await kit.user('chats-direct-peer');
      const { scope, clients } = await kit.direct(admin, peer);
      const made = await keysFor(peer, 'a', scope, [admin, peer]);
      const opId = randomId();
      const texts = [
        made.text,
        await sealed(peer, scope, made.key, 'peer', { opId }),
      ];
      const stored = await outcomes(clients[1], scope, texts);
      node.assert.deepStrictEqual(stored, ['stored', 'stored']);
      const deletion = await seal(admin, 'a', made.key, {
        scope,
        type: 'delete',
        target: opId,
        body: { at: 1 },
      });
      const refused = await outcomes(clients[0], scope, [deletion]);
      node.assert.deepStrictEqual(refused, ['entry/denied']);
    });

    await t.test('Access: unknown and withdrawn accounts', async () => {
      const unknown = await kit.login(eve, 'a', { accept: false });
      const text = await say(eve, 'stranger');
      isCode(await append(unknown, general, [text]), 'admission/required');
      isCode(
        await domain.chats.read(unknown, { chat: general }),
        'admission/required',
      );
      const user = await kit.user('chats-withdrawn');
      const before = await kit.login(user, 'a');
      ok(await domain.chats.read(before, { chat: general }));
      await kit.decide(user, 'withdraw');
      isCode(
        await domain.chats.read(before, { chat: general }),
        'auth/required',
      );
      const after = await kit.login(user, 'a', { accept: false });
      isCode(
        await domain.chats.read(after, { chat: general }),
        'admission/required',
      );
      isCode(
        await append(after, general, [await say(user, 'gone')]),
        'admission/required',
      );
    });

    await t.test('A storage device writes nothing', async () => {
      const user = await kit.user('chats-storage');
      await kit.add(user, 's', 'storage');
      const fields = (content) => ({
        scope: general,
        type: 'message',
        body: message(content),
      });
      const keeper = await kit.login(user, 's');
      const own = await write(user, 's', fields('stored'));
      isCode(await append(keeper, general, [own]), 'auth/denied');
      ok(await domain.chats.read(keeper, { chat: general }));
      const client = await kit.login(user, 'a');
      codes(await outcomes(client, general, [own]), ['entry/denied']);
      const full = await write(user, 'a', fields('full'));
      codes(await outcomes(client, general, [full]), ['stored']);
    });

    await t.test('Leaders and the node administrator delete', async () => {
      const chief = await kit.user('chats-chief');
      await kit.add(chief, 'b');
      const { administrators } = config.admission;
      administrators.push(chief.userId);
      try {
        const client = await kit.login(alice, 'a');
        const posted = async (scope, label) => {
          const target = randomId();
          const fields = { scope, type: 'message', opId: target };
          const body = message(label);
          const text = await write(alice, 'a', { ...fields, body });
          codes(await outcomes(client, scope, [text]), ['stored']);
          return { scope, type: 'delete', target, body: { at: 1 } };
        };
        const leader = await kit.login(founder, 'a');
        const removal = await posted(general, 'by the leader');
        const own = await write(founder, 'a', removal);
        codes(await outcomes(leader, general, [own]), ['stored']);

        const byNode = await posted(general, 'by the node');
        const old = await write(chief, 'a', byNode);
        await chief.handOver('b');
        chief.adminLabel = 'b';
        await kit.publish(chief);
        const admin = await kit.login(chief, 'a');
        codes(await outcomes(admin, general, [old]), ['entry/denied']);
        const now = await write(chief, 'b', byNode);
        codes(await outcomes(admin, general, [now]), ['stored']);

        const add = [
          [alice, 'member'],
          [chief, 'member'],
        ];
        const made = await kit.found(founder, 'a', { mode: 'ordinary', add });
        ok(await append(leader, made.scope, [made.text]));
        const closed = await posted(made.scope, 'members only');
        const refused = await write(chief, 'b', closed);
        codes(await outcomes(admin, made.scope, [refused]), ['entry/denied']);
      } finally {
        administrators.splice(administrators.indexOf(chief.userId), 1);
      }
    });

    await t.test('One picture per author in the list they write', async () => {
      const made = await kit.found(founder, 'a', {
        mode: 'open',
        writers: 'leaders',
        add: [[bob, 'reader']],
      });
      const feed = made.scope;
      const leader = await kit.login(founder, 'a');
      ok(await append(leader, feed, [made.text]));
      const client = await kit.login(alice, 'a');
      const other = await kit.login(eve, 'a');
      const profile = (user, scope, opId = randomId()) =>
        write(user, 'a', {
          scope,
          type: 'profile',
          opId,
          body: { picture: null },
        });
      const newest = async (chat, users) => {
        const page = ok(await domain.chats.authors(client, { chat, users }));
        const bySeq = new Map(page.entries.map((item) => [item.seq, item]));
        const ops = page.profiles.map(({ userId, seq }) => {
          const { header } = kit.entry.readEntry(bySeq.get(seq).content.op);
          node.assert.strictEqual(header.type, 'profile');
          node.assert.strictEqual(header.userId, userId);
          return header.opId;
        });
        return { ops, page };
      };
      const remove = (user, scope, target, type = 'delete') =>
        write(user, 'a', { scope, type, target, body: { at: 1 } });

      const before = (await newest(general, [alice.userId])).page.head.shown;
      const first = randomId();
      const second = randomId();
      const third = randomId();
      const texts = [
        await profile(alice, general, first),
        await profile(alice, general, second),
        await profile(eve, general, third),
      ];
      codes(await outcomes(client, general, texts), [
        'stored',
        'stored',
        'stored',
      ]);
      const { ops, page } = await newest(general, [alice.userId, bob.userId]);
      codes(ops, [second]);
      codes(page.left, []);
      node.assert.strictEqual(page.head.shown, before);

      const foreign = await remove(eve, general, second);
      codes(await outcomes(other, general, [foreign]), ['entry/denied']);
      const own = await remove(alice, general, second);
      codes(await outcomes(client, general, [own]), ['stored']);
      codes((await newest(general, [alice.userId])).ops, []);
      const back = await remove(alice, general, second, 'restore');
      codes(await outcomes(client, general, [back]), ['stored']);
      codes((await newest(general, [alice.userId])).ops, [second]);
      codes((await newest(general, [eve.userId])).ops, [third]);
      const moderated = await remove(founder, general, third);
      codes(await outcomes(leader, general, [moderated]), ['stored']);
      codes((await newest(general, [eve.userId])).ops, []);

      const file = {
        blob: 'a'.repeat(64),
        key: '',
        details: '',
        name: 'me.jpg',
        mime: 'image/jpeg',
        size: 1,
      };
      const pictured = await write(alice, 'a', {
        scope: general,
        type: 'profile',
        blobs: [file.blob],
        parts: 1,
        body: { picture: file },
      });
      codes(await outcomes(client, general, [pictured]), ['entry/blobs']);

      const lead = randomId();
      const led = await profile(founder, feed, lead);
      codes(await outcomes(leader, feed, [led]), ['stored']);
      codes((await newest(feed, [founder.userId])).ops, [lead]);
      const outside = await profile(alice, feed);
      isCode(await append(client, feed, [outside]), 'chats/forbidden');
      const reader = await kit.login(bob, 'a');
      const silent = await profile(bob, feed);
      codes(await outcomes(reader, feed, [silent]), ['entry/denied']);

      const post = randomId();
      const posted = await write(founder, 'a', {
        scope: feed,
        type: 'message',
        opId: post,
        body: message('a post'),
      });
      codes(await outcomes(leader, feed, [posted]), ['stored']);
      const comments = `${feed}/${post}`;
      const comment = randomId();
      const commented = await profile(alice, comments, comment);
      codes(await outcomes(client, comments, [commented]), ['stored']);
      codes((await newest(comments, [alice.userId])).ops, [comment]);
      codes((await newest(feed, [alice.userId])).ops, []);
    });

    await t.test('Entries that give rights or keys stay', async () => {
      const opOf = (text) => kit.entry.readEntry(text).header.opId;
      const removal = (user, scope, text) =>
        write(user, 'a', {
          scope,
          type: 'delete',
          target: opOf(text),
          body: { at: 1 },
        });
      const kept = async (scope) => {
        const page = await domain.chats.logOf(scope).read({ limit: 16 });
        node.assert.ok(page.entries.every((entry) => !entry.erased));
      };
      const leader = await kit.login(founder, 'a');
      const made = await kit.found(founder, 'a', { mode: 'open' });
      ok(await append(leader, made.scope, [made.text]));
      const about = await write(founder, 'a', {
        scope: made.scope,
        type: 'about',
        body: { name: 'Kept' },
      });
      codes(await outcomes(leader, made.scope, [about]), ['stored']);
      const asked = [made.text, about].map((text) =>
        removal(founder, made.scope, text),
      );
      const refused = await outcomes(
        leader,
        made.scope,
        await Promise.all(asked),
      );
      codes(refused, ['entry/target', 'entry/target']);
      await kept(made.scope);

      const left = await kit.user('chats-kept-left');
      const right = await kit.user('chats-kept-right');
      const { scope, clients } = await kit.direct(left, right);
      const [client] = clients;
      const keys = await keysFor(left, 'a', scope, [left, right]);
      codes(await outcomes(client, scope, [keys.text]), ['stored']);
      const gone = await seal(left, 'a', keys.key, {
        scope,
        type: 'delete',
        target: opOf(keys.text),
        body: { at: 1 },
      });
      codes(await outcomes(client, scope, [gone]), ['entry/target']);
      await kept(scope);
    });

    await t.test('Records saved together end before a failure', async () => {
      const { products } = db.globalstorage;
      const { set } = products;
      let ended = 0;
      const restore = patch(products, {
        async set(...args) {
          if (args[2] === 'broken') throw new Error('No space');
          await node.timers.promises.setTimeout(50);
          ended++;
          return set(...args);
        },
      });
      const scope = `chat:open:${randomId()}`;
      const names = ['first', 'broken', 'last'];
      const records = names.map((id) => [id, { seq: 1 }]);
      try {
        await node.assert.rejects(
          domain.chats.setAll('chat-commit', scope, records),
          { message: 'No space' },
        );
        node.assert.strictEqual(ended, 2);
      } finally {
        restore();
      }
    });

    await t.test(
      'Readers of a list read the lists of its authors',
      async () => {
        const author = await kit.user('chats-author');
        const silent = await kit.user('chats-silent');
        const reader = await kit.user('chats-reader');
        const client = await kit.login(reader, 'a');
        const read = (user, scope) =>
          domain.accounts.read(client, { userId: user.userId, scope });
        const writer = await kit.login(author, 'a');
        const text = await write(author, 'a', {
          scope: general,
          type: 'message',
          body: message('an author'),
        });
        codes(await outcomes(writer, general, [text]), ['stored']);
        ok(await read(author, general));
        isCode(await read(author), 'account/missing');
        isCode(await read(silent, general), 'account/missing');

        const made = await kit.found(founder, 'a', {
          mode: 'ordinary',
          add: [[author, 'member']],
        });
        const leader = await kit.login(founder, 'a');
        ok(await append(leader, made.scope, [made.text]));
        const closed = await write(author, 'a', {
          scope: made.scope,
          type: 'message',
          body: message('members only'),
        });
        codes(await outcomes(writer, made.scope, [closed]), ['stored']);
        isCode(await read(author, made.scope), 'account/missing');
      },
    );
  },
});
