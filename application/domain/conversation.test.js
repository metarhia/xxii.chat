({
  name: 'Direct conversation store test',
  options: {},

  async run(t) {
    const root = process.cwd();
    const open = (file) => {
      const path = node.path.join(root, file);
      return node.module.createRequire(path)(path);
    };
    const { createKit } = open('test/fixtures/multi-device/chats-kit.js');
    const { createClient, patch } = open(
      'test/fixtures/multi-device/session-client.js',
    );
    const record = open('application/static/conversation-record.js');
    const isRefused = (value) => value instanceof DomainError;
    const kit = await createKit({ domain, network: '10.0.3', isRefused });
    const { lib, login, signer } = kit;
    const talks = domain.conversation;

    const isCode = (error, code) => {
      node.assert.ok(isRefused(error), `${code} expected`);
      node.assert.strictEqual(error.code, code);
    };
    const ok = (value) => {
      node.assert.ok(!isRefused(value), `${value?.code}`);
      return value;
    };

    // Accounts of their own for each case: a pair names one conversation
    let cases = 0;
    const people = async () => {
      const tag = `conv-${++cases}`;
      const alice = await kit.user(`${tag}-alice`);
      await kit.add(alice, 'b');
      await kit.add(alice, 's', 'storage');
      const bob = await kit.user(`${tag}-bob`);
      await kit.add(bob, 'c');
      const eve = await kit.user(`${tag}-eve`);
      const id = lib.ids.conversationIdOf(alice.userId, bob.userId);
      const scope = `direct:${id}`;
      return { alice, bob, eve, conversation: id, scope };
    };

    const { fingerprint, replica } = await domain.auth.identity();
    const endpoint = 'https://chat.example';
    const home = lib.canonical.parseCanonical(
      JSON.stringify({
        endpoint,
        fingerprint,
        replica,
      }),
    );
    const author = (user, label) => {
      const { seq, head } = user.state();
      return { ...signer(user, label), home, seq, head };
    };
    const requestOf = async (user, label, peer, link) => {
      const options = {
        ...author(user, label),
        peer: peer.userId,
        peerHome: home,
        ...link,
      };
      const made = await record.createRequest(options);
      return { made, args: { text: made.text } };
    };
    const acceptOf = async (user, label, made) => {
      const options = { ...author(user, label), request: made };
      const sealed = await record.createAccept(options);
      return { text: sealed.text };
    };
    const heard = (client) =>
      client.events.filter((item) => item.name === 'protected/conversation');
    const invite = async (client) => {
      const bytes = node.crypto.randomBytes(32);
      const hash = node.crypto.hash('sha256', bytes, 'base64url');
      ok(await talks.invite(client, { hash }));
      return { token: bytes.toString('base64url'), hash };
    };

    await t.test(
      'Only served full devices manage live invitations',
      async () => {
        const { alice, bob } = await people();
        const a = await login(alice, 'a');
        const b = await login(bob, 'a');
        const s = await login(alice, 's');
        const hash = node.crypto.randomBytes(32).toString('base64url');
        const other = node.crypto.randomBytes(32).toString('base64url');
        isCode(await talks.invite(s, { hash }), 'auth/denied');
        isCode(
          await talks.invite(a, { hash: `${hash}=` }),
          'conversation/invalid',
        );
        node.assert.strictEqual(config.protected.invitations, 64);
        const before = Date.now();
        const week = 7 * 24 * 60 * 60 * 1000;
        const { expires } = ok(await talks.invite(a, { hash }));
        node.assert.ok(
          expires >= before + week && expires <= Date.now() + week,
        );
        talks.reset();
        const restore = patch(config.protected, { invitations: 1 });
        try {
          node.assert.strictEqual(
            ok(await talks.invite(a, { hash })).expires,
            expires,
          );
          isCode(await talks.invite(a, { hash: other }), 'conversation/quota');
          isCode(await talks.withdraw(b, { hash }), 'conversation/unknown');
          node.assert.strictEqual(await talks.withdraw(a, { hash }), true);
          talks.reset();
          ok(await talks.invite(a, { hash: other }));
          node.assert.strictEqual(talks.invitations.has(hash), false);
        } finally {
          restore();
        }
      },
    );

    await t.test('A request needs a full device of the initiator', async () => {
      const { alice, bob } = await people();
      const anonymous = createClient('10.0.0.8');
      const { args } = await requestOf(alice, 'a', bob);
      isCode(await talks.request(anonymous, args), 'auth/required');
      const s = await login(alice, 's');
      isCode(await talks.request(s, args), 'auth/denied');
      const a = await login(alice, 'a');
      const other = await login(bob, 'a');
      isCode(await talks.request(other, args), 'conversation/forbidden');
      const broken = { text: args.text.slice(0, -4) };
      isCode(await talks.request(a, broken), 'conversation/invalid');
      node.assert.strictEqual(
        ok(await talks.request(a, args)).status,
        'stored',
      );
      const again = ok(await talks.request(a, args));
      node.assert.strictEqual(again.status, 'duplicate');
      const second = await requestOf(alice, 'b', bob);
      const b = await login(alice, 'b');
      isCode(await talks.request(b, second.args), 'conversation/exists');
    });

    await t.test(
      'Only the peer accepts and only then the chat opens',
      async () => {
        const { alice, bob, eve, conversation, scope } = await people();
        const a = await login(alice, 'a');
        const b = await login(alice, 'b');
        const c = await login(bob, 'c');
        const x = await login(bob, 'a');
        const e = await login(eve, 'a');
        const { made, args } = await requestOf(alice, 'a', bob);
        ok(await talks.request(a, args));
        node.assert.strictEqual(heard(x).length, 1);
        node.assert.strictEqual(heard(x)[0].data.conversation, conversation);
        node.assert.strictEqual(heard(e).length, 0);
        isCode(await domain.chats.read(a, { chat: scope }), 'chats/forbidden');
        isCode(await domain.chats.read(c, { chat: scope }), 'chats/forbidden');
        const theirs = ok(await talks.list(c, {}));
        node.assert.strictEqual(theirs.items.length, 1);
        node.assert.strictEqual(theirs.items[0].request, made.text);
        node.assert.strictEqual(theirs.items[0].accept, null);
        node.assert.strictEqual(ok(await talks.list(e, {})).total, 0);
        await node.assert.rejects(acceptOf(alice, 'a', made), {
          code: 'conversation/relation',
        });
        const accepted = await acceptOf(bob, 'c', made);
        isCode(await talks.accept(a, accepted), 'conversation/forbidden');
        isCode(await talks.accept(e, accepted), 'conversation/forbidden');
        isCode(await talks.accept(b, accepted), 'conversation/forbidden');
        const done = ok(await talks.accept(c, accepted));
        node.assert.strictEqual(done.status, 'stored');
        const again = ok(await talks.accept(c, accepted));
        node.assert.strictEqual(again.status, 'duplicate');
        node.assert.strictEqual(heard(a).at(-1).data.kind, 'accept');
        ok(await domain.chats.read(a, { chat: scope }));
        ok(await domain.chats.read(c, { chat: scope }));
        isCode(await domain.chats.read(e, { chat: scope }), 'chats/forbidden');
        isCode(await talks.drop(a, { conversation }), 'conversation/exists');
      },
    );

    await t.test(
      'The requester reads the peer list only after an accept',
      async () => {
        const { alice, bob, eve } = await people();
        const a = await login(alice, 'a');
        const c = await login(bob, 'c');
        const e = await login(eve, 'a');
        const read = (client, user) =>
          domain.accounts.read(client, { userId: user.userId });
        const own = ok(await read(a, alice));
        node.assert.strictEqual(own.record.head, alice.state().head);
        isCode(await read(a, bob), 'account/missing');
        isCode(await read(c, alice), 'account/missing');
        const { made, args } = await requestOf(alice, 'a', bob);
        ok(await talks.request(a, args));
        isCode(await read(a, bob), 'account/missing');
        const subscribe = (client, user) =>
          domain.accounts.subscribe(client, { userId: user.userId });
        isCode(await subscribe(a, bob), 'account/missing');
        const asked = ok(await read(c, alice));
        const texts = asked.events.map((item) => item.text);
        node.assert.deepStrictEqual(texts, alice.texts());
        ok(await talks.accept(c, await acceptOf(bob, 'c', made)));
        const known = ok(await read(a, bob));
        node.assert.strictEqual(known.record.head, bob.state().head);
        ok(await subscribe(a, bob));
        await kit.remove(bob, 'c');
        const heads = a.events.filter((item) => item.name === 'account/head');
        node.assert.strictEqual(heads.at(-1)?.data.head, bob.state().head);
        isCode(await read(e, bob), 'account/missing');
        isCode(await read(e, alice), 'account/missing');
      },
    );

    await t.test('Pending requests can be dropped by either side', async () => {
      const { alice, bob, eve, conversation } = await people();
      const a = await login(alice, 'a');
      const c = await login(bob, 'c');
      const e = await login(eve, 'a');
      const { args } = await requestOf(alice, 'a', bob);
      ok(await talks.request(a, args));
      isCode(await talks.drop(e, { conversation }), 'conversation/unknown');
      const dropped = ok(await talks.drop(c, { conversation }));
      node.assert.strictEqual(dropped.status, 'dropped');
      node.assert.strictEqual(ok(await talks.list(a, {})).total, 0);
      ok(await talks.request(a, (await requestOf(alice, 'a', bob)).args));
    });

    await t.test(
      'Updates register a local edit session and release it',
      async () => {
        const { alice, bob, conversation } = await people();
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
            const started = await edit(id, options);
            if (id === target) opened.push(started);
            return started;
          },
        });
        const lease = { check: async () => {}, signal: undefined };
        try {
          const a = await login(alice, 'a');
          const c = await login(bob, 'c');
          const { args } = await requestOf(alice, 'a', bob);
          ok(await talks.request(a, args));
          node.assert.strictEqual(opened.length, 1);
          node.assert.strictEqual(opened[0].id, target);
          node.assert.strictEqual(opened[0].remote, 'released');
          node.assert.strictEqual(store.editing(target).length, 0);
          ok(await talks.drop(c, { conversation }));
          node.assert.strictEqual(opened.length, 2);
          node.assert.strictEqual(opened[1].remote, 'released');

          await node.assert.rejects(
            talks.update(conversation, { created: 0 }, lease),
            { code: 'conversation/invalid' },
          );
          node.assert.strictEqual(opened.length, 3);
          node.assert.strictEqual(opened[2].remote, 'released');
          node.assert.strictEqual(store.editing(target).length, 0);

          const gone = Object.assign(
            new Error('Edit base is no longer available'),
            { code: 'ECONFLICT' },
          );
          const set = store.set.bind(store);
          const undo = patch(store, {
            async set(id, ...rest) {
              if (id === target) throw gone;
              return set(id, ...rest);
            },
          });
          try {
            const { args: again } = await requestOf(alice, 'a', bob);
            isCode(await talks.request(a, again), 'conversation/invalid');
          } finally {
            undo();
          }
          node.assert.strictEqual(opened.at(-1).remote, 'released');
          node.assert.strictEqual(store.editing(target).length, 0);
        } finally {
          restore();
        }
      },
    );

    await t.test('Open requests are bounded per account', async () => {
      const { alice, bob, eve } = await people();
      const a = await login(alice, 'a');
      const other = (await requestOf(alice, 'a', eve)).args;
      isCode(await talks.request(a, other), 'conversation/invalid');
      await kit.accept(eve);
      const restore = patch(config.protected, { requests: 1 });
      try {
        ok(await talks.request(a, (await requestOf(alice, 'a', bob)).args));
        isCode(await talks.request(a, other), 'conversation/quota');
      } finally {
        restore();
      }
    });

    await t.test('Conversations survive a restart', async () => {
      const { alice, bob, scope } = await people();
      const a = await login(alice, 'a');
      const c = await login(bob, 'c');
      const { made, args } = await requestOf(alice, 'a', bob);
      ok(await talks.request(a, args));
      ok(await talks.accept(c, await acceptOf(bob, 'c', made)));
      talks.reset();
      domain.accounts.records.delete(alice.userId);
      domain.accounts.records.delete(bob.userId);
      const again = await login(bob, 'c');
      const list = ok(await talks.list(again, {}));
      node.assert.strictEqual(list.items.length, 1);
      node.assert.notStrictEqual(list.items[0].accept, null);
      ok(await domain.chats.read(again, { chat: scope }));
      const userId = alice.userId;
      const read = ok(await domain.accounts.read(again, { userId }));
      node.assert.strictEqual(read.record.head, alice.state().head);
    });

    await t.test('Admit checks the origin of both local homes', async () => {
      const { alice, bob } = await people();
      const client = await login(alice, 'a');
      await login(bob, 'a');
      const other = lib.canonical.parseCanonical(
        JSON.stringify({ ...home, endpoint: 'https://other.example' }),
      );
      const made = await record.createRequest({
        ...author(alice, 'a'),
        home: other,
        peer: bob.userId,
        peerHome: other,
      });
      const reply = await record.createAccept({
        ...author(bob, 'a'),
        home: other,
        request: made,
      });
      const pair = { request: made.text, accept: reply.text };
      isCode(await talks.admit(client, pair), 'conversation/invalid');
    });

    await t.test(
      'An existing participant can present the original pair',
      async () => {
        const { alice, bob, eve, scope } = await people();
        const x = await login(bob, 'a');
        const e = await login(eve, 'a');
        const { args, made } = await requestOf(alice, 'b', bob);
        const answer = await acceptOf(bob, 'c', made);
        const pair = { request: args.text, accept: answer.text };
        const admit = (client, given) => talks.admit(client, given);

        isCode(await admit(e, pair), 'conversation/forbidden');
        const swapped = { ...pair, accept: pair.request };
        isCode(await admit(x, swapped), 'conversation/invalid');
        const unrelated = await requestOf(alice, 'b', bob);
        const other = { ...pair, request: unrelated.args.text };
        isCode(await admit(x, other), 'conversation/invalid');
        node.assert.strictEqual(ok(await talks.list(x, {})).total, 0);

        node.assert.strictEqual(ok(await admit(x, pair)).status, 'stored');
        node.assert.strictEqual(ok(await admit(x, pair)).status, 'duplicate');
        const a = await login(alice, 'a');
        for (const client of [x, a]) {
          const { items } = ok(await talks.list(client, {}));
          node.assert.strictEqual(items.length, 1);
          node.assert.strictEqual(items[0].request, args.text);
          node.assert.strictEqual(items[0].accept, answer.text);
          ok(await domain.chats.read(client, { chat: scope }));
        }
      },
    );

    await t.test(
      'A request of a removed device is refused; present devices ask again',
      async () => {
        const { alice, bob, scope } = await people();
        const asked = await requestOf(alice, 'b', bob);
        const reply = await acceptOf(bob, 'c', asked.made);
        await kit.remove(alice, 'b');
        const old = { request: asked.args.text, accept: reply.text };
        const peer = await login(bob, 'c');
        isCode(await talks.admit(peer, old), 'conversation/invalid');
        node.assert.strictEqual(ok(await talks.list(peer, {})).total, 0);

        const a = await login(alice, 'a');
        const again = await requestOf(alice, 'a', bob);
        ok(await talks.request(a, again.args));
        const answer = await acceptOf(bob, 'c', again.made);
        node.assert.strictEqual(
          ok(await talks.accept(peer, answer)).status,
          'stored',
        );
        ok(await domain.chats.read(a, { chat: scope }));
        ok(await domain.chats.read(peer, { chat: scope }));
      },
    );

    await t.test('Policy belongs to its signer and advances once', async () => {
      const { alice, bob, conversation } = await people();
      const a = await login(alice, 'a');
      const c = await login(bob, 'c');
      const { args, made } = await requestOf(alice, 'a', bob);
      ok(await talks.request(a, args));
      const answer = await acceptOf(bob, 'c', made);
      ok(await talks.accept(c, answer));
      const change = async (kind, prior) =>
        record.createPolicy({
          ...signer(bob, 'c'),
          kind,
          prior,
          request: made,
        });
      const block = await change('block', 0);
      isCode(await talks.policy(a, block), 'conversation/forbidden');
      for (let i = 0; i < 2; i++) {
        const done = ok(await talks.policy(c, block));
        node.assert.strictEqual(done.revision, 1);
      }
      talks.reset();
      const [item] = ok(await talks.list(c, {})).items;
      node.assert.strictEqual(item.policy, block.text);
      node.assert.strictEqual(talks.active(conversation), false);
      isCode(await talks.policy(c, await change('unblock', 0)), 'entry/prior');
      ok(await talks.policy(c, await change('unblock', 1)));
      node.assert.strictEqual(talks.active(conversation), true);
      ok(await talks.policy(c, await change('remove', 2)));
      isCode(
        await talks.policy(c, await change('unblock', 3)),
        'conversation/exists',
      );
      const pair = { request: made.text, accept: answer.text };
      isCode(await talks.admit(a, pair), 'conversation/exists');
      isCode(
        await talks.request(a, (await requestOf(alice, 'a', bob)).args),
        'conversation/exists',
      );
      node.assert.strictEqual(talks.active(conversation), false);
      ok(await domain.chats.read(a, { chat: `direct:${conversation}` }));
    });

    await t.test(
      'A pending request needs its signer at acceptance',
      async () => {
        const { alice, bob } = await people();
        const a = await login(alice, 'b');
        const c = await login(bob, 'c');
        const { args, made } = await requestOf(alice, 'b', bob);
        ok(await talks.request(a, args));
        await kit.remove(alice, 'b');
        isCode(
          await talks.accept(c, await acceptOf(bob, 'c', made)),
          'conversation/invalid',
        );
      },
    );

    await t.test(
      'The local destination must still be served at the write',
      async () => {
        const { alice, bob, conversation } = await people();
        const a = await login(alice, 'a');
        await login(bob, 'a');
        const { args } = await requestOf(alice, 'a', bob);
        const { storage } = db.globalstorage;
        const edit = storage.edit.bind(storage);
        const restore = patch(storage, {
          async edit(...args) {
            const session = await edit(...args);
            await kit.decide(bob, 'withdraw');
            return session;
          },
        });
        try {
          isCode(await talks.request(a, args), 'conversation/invalid');
          node.assert.strictEqual(talks.table.has(conversation), false);
        } finally {
          restore();
        }
      },
    );

    await t.test(
      'Revocation during the final edit stops acceptance',
      async () => {
        const { alice, bob, conversation } = await people();
        const a = await login(alice, 'b');
        const c = await login(bob, 'c');
        const { args, made } = await requestOf(alice, 'b', bob);
        ok(await talks.request(a, args));
        const answer = await acceptOf(bob, 'c', made);
        const { storage } = db.globalstorage;
        const edit = storage.edit.bind(storage);
        const restore = patch(storage, {
          async edit(...args) {
            const session = await edit(...args);
            await kit.remove(alice, 'b');
            return session;
          },
        });
        try {
          isCode(await talks.accept(c, answer), 'conversation/invalid');
          node.assert.strictEqual(talks.established(conversation), false);
        } finally {
          restore();
        }
      },
    );

    await t.test('A local block stops writes but leaves history', async () => {
      const { alice, bob, scope } = await people();
      const a = await login(alice, 'a');
      const c = await login(bob, 'c');
      const { args, made } = await requestOf(alice, 'a', bob);
      ok(await talks.request(a, args));
      ok(await talks.accept(c, await acceptOf(bob, 'c', made)));
      const change = await record.createPolicy({
        ...signer(alice, 'a'),
        request: made,
        kind: 'block',
        prior: 0,
      });
      ok(await talks.policy(a, change));
      const check = (method) =>
        domain.admission.check(
          { client: c },
          { unit: 'chats', method },
          { chat: scope },
        );
      node.assert.strictEqual(await check('read'), null);
      node.assert.ok(await check('append'));
      node.assert.ok(await check('keys'));
      const other = await record.createPolicy({
        ...signer(bob, 'c'),
        request: made,
        kind: 'unblock',
        prior: 0,
      });
      ok(await talks.policy(c, other));
      node.assert.ok(await check('append'));
    });

    await t.test('A first request spends only its own link', async () => {
      const { alice, bob, conversation } = await people();
      const a = await login(alice, 'a');
      const c = await login(bob, 'c');
      const link = await invite(c);
      const other = await invite(c);
      const { args } = await requestOf(alice, 'a', bob, link);
      const send = ({ token }) => talks.request(a, { ...args, token });
      isCode(await send(other), 'conversation/exists');
      ok(await send(link));
      ok(await talks.drop(a, { conversation }));
      isCode(await send(link), 'guest/unavailable');
      isCode(await send(other), 'conversation/exists');
      node.assert.ok(talks.invitations.has(other.hash));
    });

    await t.test('Only the issuer can make a link too old', async () => {
      const { alice, bob, conversation } = await people();
      const a = await login(alice, 'a');
      const c = await login(bob, 'c');
      let { made } = await requestOf(alice, 'a', bob);
      const first = made;
      ok(await talks.request(a, made));
      ok(await talks.accept(c, await acceptOf(bob, 'c', made)));
      const remove = async (client, user, label) => {
        const policy = await record.createPolicy({
          ...signer(user, label),
          request: made,
          kind: 'remove',
          prior: 0,
        });
        ok(await talks.policy(client, policy));
        return policy;
      };
      const ask = async ({ hash, token }) => {
        const { made: next } = await requestOf(alice, 'a', bob, { hash });
        const result = await talks.request(a, { text: next.text, token });
        return { next, result };
      };
      for (const who of ['issuer', 'opener', 'both']) {
        let link = await invite(c);
        if (who !== 'opener') {
          await remove(c, bob, 'c');
          isCode((await ask(link)).result, 'guest/unavailable');
          link = await invite(c);
        }
        const change = who === 'issuer' ? null : await remove(a, alice, 'a');
        talks.reset();
        const replay = { text: first.text, token: link.token };
        isCode(await talks.request(a, replay), 'conversation/exists');
        const { next, result } = await ask(link);
        ok(result);
        made = next;
        node.assert.strictEqual(talks.active(conversation), false);
        ok(await talks.accept(c, await acceptOf(bob, 'c', made)));
        node.assert.strictEqual(talks.active(conversation), true);
        if (change) {
          isCode(await talks.policy(a, change), 'conversation/invalid');
        }
      }
    });

    await t.test(
      'Cancelling a fresh invitation preserves removal and history',
      async () => {
        const { alice, bob, conversation, scope } = await people();
        const a = await login(alice, 'a');
        const c = await login(bob, 'c');
        const { args, made } = await requestOf(alice, 'a', bob);
        ok(await talks.request(a, args));
        const answer = await acceptOf(bob, 'c', made);
        ok(await talks.accept(c, answer));
        const change = await record.createPolicy({
          ...signer(bob, 'c'),
          request: made,
          kind: 'remove',
          prior: 0,
        });
        ok(await talks.policy(c, change));
        const { token, hash } = await invite(c);
        const fresh = await requestOf(alice, 'a', bob, { hash });
        ok(await talks.request(a, { ...fresh.args, token }));
        ok(await domain.chats.read(a, { chat: scope }));
        ok(await talks.drop(a, { conversation }));
        talks.reset();
        const pair = { request: args.text, accept: answer.text };
        isCode(await talks.admit(a, pair), 'conversation/exists');
        node.assert.strictEqual(talks.active(conversation), false);
        ok(await domain.chats.read(c, { chat: scope }));
      },
    );

    for (const client of kit.clients) client.close();
  },
});
