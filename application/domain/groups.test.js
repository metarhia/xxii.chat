({
  name: 'Groups test',
  options: {},

  async run(t) {
    const open = node.module.createRequire(`${process.cwd()}/`);
    const { createKit } = open('./test/fixtures/multi-device/chats-kit.js');
    const isRefused = (value) => value instanceof DomainError;
    const kit = await createKit({ domain, network: '10.0.8', isRefused });
    const { ok, isCode } = kit;
    const { write, seal, message, keysFor, randomId } = kit;

    const same = (actual, expected) => {
      const text = (value) => JSON.stringify(value);
      node.assert.strictEqual(text(actual), text(expected));
    };
    // The code of a refused call or of each entry
    const outcomes = async (client, chat, ops) => {
      const reply = await domain.chats.append(client, { chat, ops });
      if (isRefused(reply)) return ops.map(() => reply.code);
      return reply.results.map((item) => item.code || item.status);
    };
    const one = async (client, chat, text) => {
      const codes = await outcomes(client, chat, [text]);
      return codes[0];
    };
    const typeOf = (item) => kit.entry.readStored(item).entry?.header.type;
    const byUser = (left, right) => (left.userId < right.userId ? -1 : 1);

    const foundings = new Map();
    const roster = (user, scope, prior, add = [], remove = []) => {
      const added = add.map(([member, role]) => ({
        userId: member.userId,
        role,
      }));
      const removed = remove.map((member) => member.userId);
      const body = {
        prior,
        add: added.toSorted(byUser),
        remove: removed.toSorted(),
      };
      if (prior === 0) body.founding = foundings.get(scope);
      return write(user, 'a', { scope, type: 'members', body });
    };
    const say = (user, scope, content, fields = {}) => {
      const body = message(content);
      return write(user, 'a', { scope, type: 'message', body, ...fields });
    };
    const sealed = (user, scope, key, content, fields = {}) => {
      const body = message(content);
      const entry = { scope, type: 'message', body, ...fields };
      return seal(user, 'a', key, entry);
    };
    const people = [];
    for (const name of ['owner', 'admin', 'member', 'reader', 'outsider']) {
      people.push(await kit.user(`group-${name}`));
    }
    const [owner, admin, member, reader, outsider] = people;
    // A chat of the owner; its first `members` entry carries the founding
    const scopeOf = async (mode) => {
      const { scope, founding } = await kit.foundingOf(owner, { mode });
      foundings.set(scope, founding);
      return scope;
    };
    const clients = new Map();
    const clientOf = async (user) => {
      if (!clients.has(user)) clients.set(user, await kit.login(user, 'a'));
      return clients.get(user);
    };
    for (const user of people) {
      await clientOf(user);
    }

    const create = async (mode, add = []) => {
      const scope = await scopeOf(mode);
      const first = await roster(owner, scope, 0, [[owner, 'owner'], ...add]);
      const code = await one(await clientOf(owner), scope, first);
      node.assert.strictEqual(code, 'stored');
      return scope;
    };

    await t.test('Creation: the first entry, two at once', async () => {
      const scope = await scopeOf('ordinary');
      const early = await say(owner, scope, 'too early');
      const before = await one(await clientOf(owner), scope, early);
      node.assert.strictEqual(before, 'chats/forbidden');
      const read = await domain.chats.read(await clientOf(owner), {
        chat: scope,
      });
      isCode(read, 'chats/forbidden');
      const mine = await roster(owner, scope, 0, [[owner, 'owner']]);
      const rival = await roster(owner, scope, 0, [[owner, 'owner']]);
      const codes = await Promise.all([
        one(await clientOf(owner), scope, mine),
        one(await clientOf(owner), scope, rival),
      ]);
      same(codes.toSorted(), ['entry/prior', 'stored']);
      const other = await scopeOf('ordinary');
      const wrong = await roster(owner, other, 0, [[owner, 'member']]);
      const code = await one(await clientOf(owner), other, wrong);
      node.assert.strictEqual(code, 'entry/founding');
      const later = await roster(owner, other, 1, [[owner, 'owner']]);
      const unfounded = await one(await clientOf(owner), other, later);
      node.assert.strictEqual(unfounded, 'chats/forbidden');
      const third = await scopeOf('ordinary');
      const founding = await roster(owner, third, 0, [[owner, 'owner']]);
      const named = await say(owner, third, 'right after');
      const both = await outcomes(await clientOf(owner), third, [
        founding,
        named,
      ]);
      same(both, ['stored', 'stored']);
    });

    await t.test('Roles: who adds, changes and removes whom', async () => {
      const scope = await create('ordinary', [
        [admin, 'admin'],
        [member, 'member'],
        [reader, 'reader'],
      ]);
      let prior = 1;
      const step = async (user, add, remove, expected) => {
        const text = await roster(user, scope, prior, add, remove);
        const code = await one(await clientOf(user), scope, text);
        node.assert.strictEqual(code, expected);
        if (code === 'stored') {
          prior = (await domain.chats.groupOf(scope)).roster;
        }
      };
      await step(member, [[outsider, 'member']], [], 'entry/role');
      await step(admin, [[outsider, 'admin']], [], 'entry/role');
      await step(admin, [[outsider, 'member']], [], 'stored');
      await step(admin, [], [outsider], 'stored');
      await step(reader, [[outsider, 'reader']], [], 'entry/role');
      await step(admin, [], [outsider], 'entry/member');
      await step(admin, [], [owner], 'entry/role');
      await step(owner, [], [owner], 'entry/owner');
      await step(owner, [[member, 'admin']], [], 'stored');
      await step(reader, [], [reader], 'stored');
      const stale = await roster(owner, scope, 1, [[reader, 'reader']]);
      const code = await one(await clientOf(owner), scope, stale);
      node.assert.strictEqual(code, 'entry/prior');
      const unknown = await kit.user('group-unaccepted');
      await step(owner, [[unknown, 'member']], [], 'entry/admission');
      const text = await say(reader, scope, 'gone reader');
      const gone = await one(await clientOf(reader), scope, text);
      node.assert.strictEqual(gone, 'chats/forbidden');
    });

    await t.test('A listed administrator signs in before joining', async () => {
      const chief = await kit.user('group-chief');
      const { administrators } = config.admission;
      administrators.push(chief.userId);
      try {
        const self = await clientOf(owner);
        const scope = await create('closed', [[member, 'member']]);
        const code = (text) => one(self, scope, text);
        const joining = [[chief, 'member']];
        node.assert.ok(domain.admission.serves({ userId: chief.userId }));
        for (const mode of ['open', 'ordinary', 'closed']) {
          const chat = await scopeOf(mode);
          const add = [[owner, 'owner'], ...joining];
          const founding = await roster(owner, chat, 0, add);
          const refused = await one(self, chat, founding);
          node.assert.strictEqual(refused, 'entry/admission');
        }
        const added = await roster(owner, scope, 1, joining);
        node.assert.strictEqual(await code(added), 'entry/admission');
        const swap = await roster(owner, scope, 1, joining, [member]);
        node.assert.strictEqual(await code(swap), 'entry/admission');
        const both = [[outsider, 'member'], ...joining];
        const several = await roster(owner, scope, 1, both);
        node.assert.strictEqual(await code(several), 'entry/admission');
        const before = await keysFor(owner, 'a', scope, [owner, member]);
        const early = await sealed(owner, scope, before.key, 'goes out');
        same(await outcomes(self, scope, [before.text, early]), [
          'stored',
          'stored',
        ]);
        await kit.login(chief, 'a');
        const later = await roster(owner, scope, 1, joining);
        node.assert.strictEqual(await code(later), 'stored');
        const everyone = [owner, member, chief];
        const after = await keysFor(owner, 'a', scope, everyone);
        const next = await sealed(owner, scope, after.key, 'for all');
        same(await outcomes(self, scope, [after.text, next]), [
          'stored',
          'stored',
        ]);
      } finally {
        administrators.splice(administrators.indexOf(chief.userId), 1);
      }
    });

    await t.test('Readers read; only leaders name the group', async () => {
      const scope = await create('ordinary', [
        [member, 'member'],
        [reader, 'reader'],
      ]);
      const reading = await clientOf(reader);
      ok(await domain.chats.read(reading, { chat: scope }));
      const text = await say(reader, scope, 'a reader writes');
      node.assert.strictEqual(await one(reading, scope, text), 'entry/denied');
      const about = await write(member, 'a', {
        scope,
        type: 'about',
        body: { name: 'Renamed' },
      });
      const code = await one(await clientOf(member), scope, about);
      node.assert.strictEqual(code, 'entry/denied');
    });

    await t.test('An about names the about it replaces', async () => {
      const scope = await create('ordinary', [[admin, 'admin']]);
      const about = (user, name, target = '', opId = randomId()) =>
        write(user, 'a', {
          scope,
          type: 'about',
          opId,
          target,
          body: { name },
        });
      const ownerClient = await clientOf(owner);
      const adminClient = await clientOf(admin);
      const first = await about(owner, 'First');
      const rival = await about(admin, 'Rival');
      const codes = await Promise.all([
        one(ownerClient, scope, first),
        one(adminClient, scope, rival),
      ]);
      same(codes.toSorted(), ['entry/prior', 'stored']);
      const { op } = (await domain.chats.groupOf(scope)).about;
      const stale = await about(admin, 'Stale', randomId());
      node.assert.strictEqual(
        await one(adminClient, scope, stale),
        'entry/prior',
      );
      const secondOp = randomId();
      const second = await about(owner, 'Second', op, secondOp);
      const third = await about(owner, 'Third', secondOp);
      same(await outcomes(ownerClient, scope, [second, third]), [
        'stored',
        'stored',
      ]);
      const again = await outcomes(ownerClient, scope, [second]);
      same(again, ['duplicate']);
      const late = await about(admin, 'Late', op);
      node.assert.strictEqual(
        await one(adminClient, scope, late),
        'entry/prior',
      );
    });

    await t.test('A removed member loses reading and events', async () => {
      const scope = await create('ordinary', [[member, 'member']]);
      const watcher = await kit.login(member, 'a');
      ok(await domain.chats.subscribe(watcher));
      ok(await domain.chats.read(watcher, { chat: scope }));
      const removal = await roster(owner, scope, 1, [], [member]);
      const code = await one(await clientOf(owner), scope, removal);
      node.assert.strictEqual(code, 'stored');
      const named = (name) =>
        watcher.events.filter((item) => item.name === name);
      node.assert.strictEqual(named('chats/removed').length, 1);
      watcher.events.length = 0;
      const after = await say(owner, scope, 'after removal');
      node.assert.strictEqual(
        await one(await clientOf(owner), scope, after),
        'stored',
      );
      node.assert.strictEqual(named('chats/head').length, 0);
      const read = await domain.chats.read(watcher, { chat: scope });
      isCode(read, 'chats/forbidden');
    });

    await t.test('Moderation only in ordinary groups', async () => {
      const ordinary = await create('ordinary', [
        [admin, 'admin'],
        [member, 'member'],
      ]);
      const opId = randomId();
      const own = await say(member, ordinary, 'moderated', { opId });
      ok(
        await domain.chats.append(await clientOf(member), {
          chat: ordinary,
          ops: [own],
        }),
      );
      const deletion = await write(admin, 'a', {
        scope: ordinary,
        type: 'delete',
        target: opId,
        body: { at: 1 },
      });
      const deleted = await one(await clientOf(admin), ordinary, deletion);
      node.assert.strictEqual(deleted, 'stored');

      const closed = await create('closed', [
        [admin, 'admin'],
        [member, 'member'],
      ]);
      const all = [owner, admin, member];
      const mine = await keysFor(member, 'a', closed, all);
      const target = randomId();
      const posted = await outcomes(await clientOf(member), closed, [
        mine.text,
        await sealed(member, closed, mine.key, 'sealed', { opId: target }),
      ]);
      same(posted, ['stored', 'stored']);
      const refused = await seal(admin, 'a', mine.key, {
        scope: closed,
        type: 'delete',
        target,
        body: { at: 1 },
      });
      const codes = await outcomes(await clientOf(admin), closed, [refused]);
      same(codes, ['entry/denied']);
    });

    await t.test('Closed keys: members, a roster change, the cap', async () => {
      const scope = await create('closed', [[member, 'member']]);
      const self = await clientOf(owner);
      const code = async (made) => one(self, scope, made.text ?? made);
      const stranger = await keysFor(owner, 'a', scope, [owner, outsider]);
      node.assert.strictEqual(await code(stranger), 'keys/members');
      const short = await keysFor(owner, 'a', scope, [owner]);
      node.assert.strictEqual(await code(short), 'keys/members');
      const first = await keysFor(owner, 'a', scope, [owner, member]);
      node.assert.strictEqual(await code(first), 'stored');
      const before = await sealed(owner, scope, first.key, 'first');
      node.assert.strictEqual(await code(before), 'stored');
      const added = await roster(owner, scope, 1, [[admin, 'member']]);
      node.assert.strictEqual(await code(added), 'stored');
      const old = await sealed(owner, scope, first.key, 'old roster');
      node.assert.strictEqual(await code(old), 'entry/key');
      const hint = ok(await domain.chats.keys(self, { chat: scope }));
      node.assert.strictEqual(hint.key.stale, true);
      const everyone = [owner, member, admin];
      const fresh = await keysFor(member, 'a', scope, everyone);
      const memberClient = await clientOf(member);
      same(
        await outcomes(memberClient, scope, [
          fresh.text,
          await sealed(member, scope, fresh.key, 'new key'),
        ]),
        ['stored', 'stored'],
      );
      const library = domain.chats.library();
      const keys = { ...library.keys, MAX_ACCOUNTS: 3 };
      const original = domain.chats.library;
      domain.chats.library = () => ({ ...library, keys });
      try {
        const { roster: prior } = await domain.chats.groupOf(scope);
        const full = await roster(owner, scope, prior, [[reader, 'reader']]);
        node.assert.strictEqual(await code(full), 'entry/accounts');
        const swap = await roster(owner, scope, prior, [], [admin]);
        node.assert.strictEqual(await code(swap), 'stored');
        const open = await create('ordinary', [
          [member, 'member'],
          [admin, 'member'],
          [reader, 'reader'],
        ]);
        node.assert.ok(open);
      } finally {
        domain.chats.library = original;
      }
    });

    await t.test('Keys: the hint pages the member accounts', async () => {
      const scope = await create('closed', [[member, 'member']]);
      const reading = await clientOf(member);
      const empty = ok(await domain.chats.keys(reading, { chat: scope }));
      node.assert.strictEqual(empty.key, null);
      const made = await keysFor(owner, 'a', scope, [owner, member]);
      node.assert.strictEqual(
        await one(await clientOf(owner), scope, made.text),
        'stored',
      );
      const first = ok(
        await domain.chats.keys(reading, { chat: scope, limit: 1 }),
      );
      node.assert.strictEqual(first.members.length, 1);
      node.assert.strictEqual(first.key.commit, made.body.commit);
      node.assert.strictEqual(first.key.author, owner.userId);
      const [[userId]] = first.members;
      node.assert.strictEqual(first.next, userId);
      const rest = ok(
        await domain.chats.keys(reading, { chat: scope, after: first.next }),
      );
      const ids = [userId, ...rest.members.map((item) => item[0])];
      same(ids, [owner.userId, member.userId].toSorted());
      node.assert.strictEqual(rest.next, '');
      const [, number, publicKey] = rest.members[0];
      const account = [owner, member].find((user) => user.userId === ids[1]);
      node.assert.strictEqual(number, account.state().number);
      node.assert.strictEqual(publicKey, account.state().public);
      isCode(
        await domain.chats.keys(reading, { chat: scope, limit: 257 }),
        'chats/invalid',
      );
      const ordinary = await create('ordinary');
      const clear = await keysFor(owner, 'a', ordinary, [owner]).catch(
        (error) => error,
      );
      node.assert.strictEqual(clear.code, 'entry/type');
    });

    await t.test('Roster pages follow prior', async () => {
      const scope = await create('closed', [[member, 'member']]);
      const self = await clientOf(owner);
      let prior = 1;
      for (const user of [admin, reader]) {
        const text = await roster(owner, scope, prior, [[user, 'member']]);
        node.assert.strictEqual(await one(self, scope, text), 'stored');
        prior = (await domain.chats.groupOf(scope)).roster;
      }
      const seqsOf = (page) =>
        page.entries
          .filter((item) => 'content' in item && typeOf(item) === 'members')
          .map((item) => item.seq)
          .toSorted((a, b) => b - a);
      const newcomer = await clientOf(reader);
      const page = ok(await domain.chats.roster(newcomer, { chat: scope }));
      same(seqsOf(page), [prior, 2, 1]);
      node.assert.strictEqual(page.next, 0);
      const below = ok(
        await domain.chats.roster(newcomer, {
          chat: scope,
          before: prior,
          after: 1,
        }),
      );
      same(seqsOf(below), [2]);
      const step = below.entries.find((item) => item.seq === prior);
      node.assert.ok(step && !('content' in step));
      const all = [owner, member, admin, reader];
      const keys = await keysFor(owner, 'a', scope, all);
      node.assert.strictEqual(await one(self, scope, keys.text), 'stored');
      const removal = await roster(owner, scope, prior, [], [admin]);
      node.assert.strictEqual(await one(self, scope, removal), 'stored');
      const { roster: newest } = await domain.chats.groupOf(scope);
      const between = { chat: scope, before: newest };
      isCode(await domain.chats.roster(newcomer, between), 'chats/invalid');
      const stranger = await kit.login(outsider, 'a');
      isCode(
        await domain.chats.roster(stranger, { chat: scope }),
        'chats/forbidden',
      );
    });

    await t.test('A kept picture needs no upload', async () => {
      const scope = await create('ordinary', [[admin, 'admin']]);
      const { storage } = db.globalstorage;
      const bytes = node.crypto.randomBytes(64);
      const digest = node.crypto.hash('sha256', bytes);
      const namespace = 'files';
      const draft = await storage.binary.open({ namespace, size: 64 });
      await draft.write(bytes, 0);
      const binary = await draft.seal();
      await draft.close();
      node.assert.strictEqual(binary.digest, digest);
      const picture = {
        blob: digest,
        key: '',
        details: '',
        name: 'p.png',
        mime: 'image/png',
        size: 64,
      };
      const about = (user, opId, target = '') =>
        write(user, 'a', {
          scope,
          type: 'about',
          opId,
          target,
          blobs: [digest],
          body: { name: 'Group', picture },
        });
      const ownerClient = await clientOf(owner);
      const firstOp = randomId();
      node.assert.strictEqual(
        await one(ownerClient, scope, await about(owner, firstOp)),
        'entry/blobs',
      );
      await domain.blobs.stage(scope, firstOp, binary, owner.userId);
      const foreignOp = randomId();
      await domain.blobs.stage(scope, foreignOp, binary, admin.userId);
      node.assert.strictEqual(
        await one(ownerClient, scope, await about(owner, foreignOp)),
        'entry/blobs',
      );
      node.assert.strictEqual(
        await one(ownerClient, scope, await about(owner, firstOp)),
        'stored',
      );
      const keptOp = randomId();
      const adminClient = await clientOf(admin);
      const reference = { hash: 'sha256', digest, size: 64 };
      const transfer = () =>
        domain.blobs.transfer(adminClient, {
          mode: 'write',
          chat: scope,
          operation: keptOp,
          id: digest,
          reference,
        });
      const upload = ok(await transfer());
      node.assert.ok(upload.token);
      ok(
        await domain.blobs.transfer(adminClient, {
          mode: 'release',
          ...upload,
        }),
      );
      const from = { chat: scope, operation: firstOp };
      const args = { chat: scope, operation: keptOp, from, ids: [digest] };
      node.assert.strictEqual(
        ok(await domain.blobs.copy(adminClient, args)),
        true,
      );
      node.assert.strictEqual(ok(await transfer()).status, 'duplicate');
      node.assert.strictEqual(
        await one(adminClient, scope, await about(admin, keptOp, firstOp)),
        'stored',
      );
      const kept = await domain.blobs.refOf(
        scope,
        admin.userId,
        keptOp,
        digest,
      );
      node.assert.strictEqual(kept.data.userId, admin.userId);
      const read = ok(
        await domain.blobs.transfer(ownerClient, {
          mode: 'read',
          chat: scope,
          id: digest,
          operation: keptOp,
        }),
      );
      ok(
        await domain.blobs.transfer(ownerClient, { mode: 'release', ...read }),
      );
    });

    await t.test('A call carries one members entry', async () => {
      const scope = await create('ordinary');
      const ops = [
        await roster(owner, scope, 1, [[member, 'member']]),
        await roster(owner, scope, 1, [[reader, 'reader']]),
      ];
      const client = await clientOf(owner);
      same(
        await outcomes(client, scope, ops),
        ops.map(() => 'chats/invalid'),
      );
      same(await outcomes(client, scope, [ops[0]]), ['stored']);
    });

    await t.test('A text sent twice at once is stored once', async () => {
      const scope = await create('ordinary');
      const text = await say(owner, scope, 'twice');
      const codes = await Promise.all([
        one(await clientOf(owner), scope, text),
        one(await clientOf(owner), scope, text),
      ]);
      same(codes.toSorted(), ['duplicate', 'stored']);
    });
  },
});
