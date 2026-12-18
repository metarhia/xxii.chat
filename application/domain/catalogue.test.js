({
  name: 'Chats and catalogue test',
  options: {},

  async run(t) {
    const root = process.cwd();
    const open = (file) => {
      const path = node.path.join(root, file);
      return node.module.createRequire(path)(path);
    };
    const { createKit } = open('test/fixtures/multi-device/chats-kit.js');
    const isRefused = (value) => value instanceof DomainError;
    const kit = await createKit({ domain, network: '10.0.37', isRefused });
    const chats = domain.chats;

    const ok = (value) => {
      node.assert.ok(!isRefused(value), `${value?.code} ${value?.cause}`);
      return value;
    };
    const isCode = (value, code) => {
      node.assert.ok(isRefused(value), `${code} expected`);
      node.assert.strictEqual(value.code, code);
    };

    const alice = await kit.user('scope-alice');
    const bob = await kit.user('scope-bob');
    const owner = await kit.login(alice, 'a');
    const other = await kit.login(bob, 'a');

    const statusOf = async (client, chat, text) => {
      const done = await chats.append(client, { chat, ops: [text] });
      if (isRefused(done)) return done.code;
      const [result] = done.results;
      return result.code || result.status;
    };
    const say = (user, scope, opId = kit.randomId()) =>
      kit.write(user, 'a', {
        scope,
        type: 'message',
        opId,
        body: kit.message('hello'),
      });
    const founded = async (mode, writers) => {
      const made = await kit.found(alice, 'a', { mode, writers });
      node.assert.strictEqual(
        await statusOf(owner, made.scope, made.text),
        'stored',
      );
      return made;
    };
    const rightsOf = async (client, scope) => {
      const principal = domain.auth.principal(client);
      const found = await chats.rights(principal, chats.chatOf(scope));
      const { read, write, lead } = found;
      return { read, write, lead };
    };

    await t.test('A chat is founded by its first entry', async () => {
      const made = await kit.found(alice, 'a', {
        mode: 'ordinary',
        writers: 'all',
      });
      const body = {
        prior: 0,
        add: [{ userId: alice.userId, role: 'owner' }],
        remove: [],
        founding: made.founding,
      };
      const moved = `chat:ordinary:${kit.randomId()}`;
      const elsewhere = await kit.write(alice, 'a', {
        scope: moved,
        type: 'members',
        body,
      });
      node.assert.strictEqual(
        await statusOf(owner, moved, elsewhere),
        'entry/founding',
      );
      const foreign = await kit.write(bob, 'a', {
        scope: made.scope,
        type: 'members',
        body,
      });
      node.assert.strictEqual(
        await statusOf(other, made.scope, foreign),
        'entry/founding',
      );
      node.assert.strictEqual(
        await statusOf(owner, made.scope, made.text),
        'stored',
      );
      const group = await chats.groupOf(made.scope);
      node.assert.deepStrictEqual({ ...group.founding }, { ...made.founding });
      const again = await kit.found(alice, 'a', {
        mode: 'ordinary',
        writers: 'all',
      });
      const late = await kit.write(alice, 'a', {
        scope: made.scope,
        type: 'members',
        body: { ...body, founding: again.founding },
      });
      node.assert.notStrictEqual(
        await statusOf(owner, made.scope, late),
        'stored',
      );
    });

    await t.test('Rights follow mode, writers and roster', async () => {
      const room = await founded('open', 'all');
      node.assert.deepStrictEqual(await rightsOf(other, room.scope), {
        read: true,
        write: true,
        lead: false,
      });
      node.assert.deepStrictEqual(await rightsOf(owner, room.scope), {
        read: true,
        write: true,
        lead: true,
      });
      node.assert.strictEqual(
        await statusOf(other, room.scope, await say(bob, room.scope)),
        'stored',
      );
      const feed = await founded('open', 'leaders');
      node.assert.deepStrictEqual(await rightsOf(other, feed.scope), {
        read: true,
        write: false,
        lead: false,
      });
      node.assert.strictEqual(
        await statusOf(other, feed.scope, await say(bob, feed.scope)),
        'chats/forbidden',
      );
      const post = kit.randomId();
      node.assert.strictEqual(
        await statusOf(owner, feed.scope, await say(alice, feed.scope, post)),
        'stored',
      );
      const thread = `${feed.scope}/${post}`;
      node.assert.deepStrictEqual(await rightsOf(other, thread), {
        read: true,
        write: true,
        lead: false,
      });
      node.assert.strictEqual(
        await statusOf(other, thread, await say(bob, thread)),
        'stored',
      );
      const loose = `${room.scope}/${kit.randomId()}`;
      node.assert.strictEqual(
        await statusOf(other, loose, await say(bob, loose)),
        'chats/unknown',
      );
      const group = await founded('ordinary', 'all');
      node.assert.deepStrictEqual(await rightsOf(other, group.scope), {
        read: false,
        write: false,
        lead: false,
      });
      isCode(await chats.read(other, { chat: group.scope }), 'chats/forbidden');
      const add = await kit.write(alice, 'a', {
        scope: group.scope,
        type: 'members',
        body: {
          prior: 1,
          add: [{ userId: bob.userId, role: 'member' }],
          remove: [],
        },
      });
      node.assert.strictEqual(
        await statusOf(owner, group.scope, add),
        'stored',
      );
      node.assert.deepStrictEqual(await rightsOf(other, group.scope), {
        read: true,
        write: true,
        lead: false,
      });
      node.assert.strictEqual(
        await statusOf(other, group.scope, await say(bob, group.scope)),
        'stored',
      );
      const about = await kit.write(bob, 'a', {
        scope: group.scope,
        type: 'about',
        body: { name: 'Renamed' },
      });
      node.assert.strictEqual(
        await statusOf(other, group.scope, about),
        'entry/denied',
      );
      ok(await chats.read(other, { chat: group.scope }));
    });

    await t.test('The roster gives a follower the newest about', async () => {
      const room = await founded('open', 'all');
      const about = await kit.write(alice, 'a', {
        scope: room.scope,
        type: 'about',
        body: { name: 'Lobby' },
      });
      node.assert.strictEqual(
        await statusOf(owner, room.scope, about),
        'stored',
      );
      const { readStored } = chats.library().entry;
      const typesOf = (reply) =>
        ok(reply).entries.map((item) => readStored(item).entry.header.type);
      const roster = (args) =>
        chats.roster(other, { chat: room.scope, ...args });
      const first = typesOf(await roster({}));
      node.assert.ok(first.includes('members'), first.join());
      const named = typesOf(await roster({ after: 1 }));
      node.assert.ok(named.includes('about'), named.join());
      const known = typesOf(await roster({ after: 2 }));
      node.assert.deepStrictEqual(known, []);
    });

    await t.test(
      'The catalogue shows open chats its administrator lists',
      async () => {
        const service = domain.catalogue;
        const room = await founded('open', 'all');
        const feed = await founded('open', 'leaders');
        const group = await founded('ordinary', 'all');
        const unknown = `chat:open:${kit.randomId()}`;
        const list = (chat, shown = true) =>
          service.list(owner, { chat, shown });
        isCode(await list(group.scope), 'chats/invalid');
        isCode(await list(unknown), 'chats/unknown');
        isCode(await list(room.scope, 'yes'), 'chats/invalid');
        node.assert.strictEqual(ok(await list(room.scope)), true);
        node.assert.strictEqual(ok(await list(feed.scope)), true);
        const all = async () => {
          const page = ok(await service.catalogue(other, { limit: 64 }));
          return new Map(Array.from(page.chats, (card) => [card.chat, card]));
        };
        const shown = await all();
        node.assert.strictEqual(shown.get(room.scope)?.shown, 'chat');
        node.assert.strictEqual(shown.get(feed.scope)?.shown, 'feed');
        node.assert.strictEqual(shown.has(group.scope), false);
        node.assert.strictEqual(ok(await list(room.scope, false)), true);
        node.assert.strictEqual((await all()).has(room.scope), false);
        const first = ok(await service.catalogue(other, { limit: 1 }));
        node.assert.strictEqual(first.chats.length, 1);
        node.assert.strictEqual(first.next, first.chats[0].chat);
        isCode(await service.catalogue(other, { limit: 65 }), 'chats/invalid');
        const check = (client) =>
          domain.admission.check(
            { client },
            { unit: 'chats', method: 'list' },
            { chat: room.scope, shown: true },
          );
        node.assert.notStrictEqual(await check(other), null);
      },
    );
  },
});
