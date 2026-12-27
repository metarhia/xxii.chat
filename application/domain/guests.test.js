({
  name: 'Guests of a direct chat',
  options: {},

  async run(t) {
    const open = node.module.createRequire(`${process.cwd()}/`);
    const { createKit, ORIGIN } = open(
      './test/fixtures/multi-device/chats-kit.js',
    );
    const session = open('./test/fixtures/multi-device/session-client.js');
    const codec = open('./application/static/conversation-record.js');
    const protocol = open('./application/static/auth.js');
    const isRefused = (value) => value instanceof DomainError;
    const kit = await createKit({ domain, network: '10.0.63', isRefused });
    const { ok } = kit;
    const { auth, accounts, admission, conversation: talks, guests } = domain;
    const { strictEqual: equal } = node.assert;
    const refused = (value, code = 'guest/unavailable') =>
      equal(value?.code, code);
    const plain = (value) =>
      kit.lib.canonical.parseCanonical(JSON.stringify(value));
    const { fingerprint, replica } = await auth.identity();
    const home = plain({ endpoint: ORIGIN, fingerprint, replica });
    const away = plain({
      endpoint: 'https://other.example',
      fingerprint: 'b'.repeat(64),
      replica: node.crypto.randomUUID(),
    });
    let count = 0;
    const connections = [];
    const challenge = async (origin = ORIGIN, source) => {
      const client = session.createClient(source ?? `10.0.64.${++count}`);
      connections.push(client);
      const reply = ok(
        await auth.challenge(client, {
          protocol: 1,
          suite: 'xxii-md-v1',
          nonce: node.crypto.randomUUID(),
          origin,
        }),
      );
      return { client, challenge: reply.challenge };
    };
    const signer = (user, home, label = 'a') => {
      const { seq, head } = user.state();
      return { ...kit.signer(user, label), seq, head, home };
    };
    const invite = async (owner) => {
      const bytes = node.crypto.randomBytes(32);
      const hash = node.crypto.hash('sha256', bytes, 'base64url');
      const token = bytes.toString('base64url');
      ok(await talks.invite(owner, { hash }));
      return { token, hash };
    };
    const pair = async (first) => {
      const tag = ++count;
      let alice = await kit.user(`away-${tag}`);
      let bob = await kit.user(`home-${tag}`);
      if (first !== undefined && alice.userId < bob.userId !== first) {
        [alice, bob] = [bob, alice];
      }
      const owner = await kit.login(bob, 'a');
      const { client } = await challenge();
      const { token, hash } = await invite(owner);
      const request = await codec.createRequest({
        ...signer(alice, away),
        peer: bob.userId,
        peerHome: home,
        hash,
      });
      const { conversation, userId } = request.body;
      const evidence = (options = {}) =>
        guests.evidence(client, {
          conversation,
          userId,
          after: 0,
          events: alice.texts(),
          token,
          ...options,
        });
      const introduce = (options = {}) =>
        talks.introduce(client, {
          text: request.text,
          token,
          ...options,
        });
      const accept = async () => {
        const answer = await codec.createAccept({
          ...signer(bob, home),
          request,
        });
        return talks.accept(owner, { text: answer.text });
      };
      const policy = async (kind, prior) => {
        const change = await codec.createPolicy({
          ...signer(bob, home),
          request,
          kind,
          prior,
        });
        return talks.policy(owner, { text: change.text });
      };
      const chat = `direct:${conversation}`;
      return {
        alice,
        bob,
        client,
        owner,
        token,
        hash,
        request,
        conversation,
        userId,
        chat,
        evidence,
        introduce,
        accept,
        policy,
      };
    };

    await t.test('Only the four guest methods precede sign-in', async () => {
      const { client } = await challenge();
      const allowed = [
        'auth/challenge',
        'auth/authenticate',
        'auth/evidence',
        'protected/introduce',
      ];
      for (const name of [...admission.methods.keys(), 'unknown/next']) {
        const [unit, method] = name.split('/');
        const result = await admission.check(
          { client },
          { unit, method },
          { nonce: node.crypto.randomUUID() },
        );
        if (allowed.includes(name)) equal(result, null, name);
        else equal(result?.code, 'guest/unavailable', name);
      }
    });

    await t.test(
      'A refused challenge cannot open evidence or introductions',
      async () => {
        const p = await pair();
        const client = session.createClient('10.0.64.251');
        connections.push(client);
        const restore = session.patch(config.auth, { perConnection: 0 });
        try {
          const args = {
            protocol: 1,
            suite: 'xxii-md-v1',
            origin: ORIGIN,
            nonce: node.crypto.randomUUID(),
          };
          refused(await auth.challenge(client, args));
        } finally {
          restore();
        }
        const { userId, conversation, token } = p;
        const events = p.alice.texts();
        const page = { userId, conversation, after: 0, events, token };
        refused(await guests.evidence(client, page));
        equal(await p.evidence(), true);
        refused(await talks.introduce(client, { token, text: p.request.text }));
      },
    );

    await t.test(
      'Evidence checks bounds and permission before replay',
      async () => {
        const p = await pair();
        const valid = p.alice.texts();
        const bad = [
          [],
          Array(17).fill(''),
          ['💬'.repeat(2049)],
          Array(9).fill('a'.repeat(8192)),
          ['{}'],
        ];
        for (const events of bad) refused(await p.evidence({ events }));
        refused(await p.evidence({ after: 1 }));
        refused(await p.evidence({ token: undefined }));
        refused(await p.evidence({ token: p.hash }));
        refused(await p.evidence({ userId: p.bob.userId }));
        refused(await p.evidence({ events: p.bob.texts() }));
        equal(await p.evidence({ events: valid }), true);
        equal(await accounts.recordOf(p.userId), null);
        equal(admission.serves({ userId: p.userId }), false);
        equal(auth.principal(p.client), null);
        refused(
          await accounts.read(p.owner, { userId: p.userId }),
          'account/missing',
        );
        ok(await talks.withdraw(p.owner, { hash: p.hash }));
        refused(await p.evidence());
        equal(accounts.foreign.has(p.userId), false);
      },
    );

    await t.test(
      'Only the first valid introduction spends the token',
      async () => {
        const p = await pair();
        refused(await p.introduce());
        equal(await p.evidence(), true);
        refused(await p.introduce({ text: p.request.text.slice(1) }));
        const other = await codec.createRequest({
          ...signer(p.alice, away),
          peer: p.bob.userId,
          peerHome: away,
          hash: p.hash,
        });
        refused(await p.introduce({ text: other.text }));
        const link = await invite(p.owner);
        refused(await p.introduce(link));
        equal(talks.invitations.has(link.hash), true);
        equal(await p.introduce(), true);
        talks.reset();
        equal(await p.introduce(), true);
        refused(await p.evidence());
        equal(
          await p.evidence({ token: undefined, request: p.request.digest }),
          true,
        );
        const page = ok(await accounts.read(p.owner, { userId: p.userId }));
        equal(page.events[0].text, p.alice.texts()[0]);
        ok(await talks.drop(p.owner, { conversation: p.conversation }));
        refused(await p.introduce());
        refused(await p.introduce(link));
        equal(accounts.foreign.has(p.userId), false);
        const late = await pair();
        equal(await late.evidence(), true);
        talks.invitations.get(late.hash).expires = Date.now();
        refused(await late.evidence());
        refused(await late.introduce());
        await talks.expire();
        equal(accounts.foreign.has(late.userId), false);
      },
    );

    await t.test(
      'A shorter list stays behind, only a verified fork stops access',
      async () => {
        const p = await pair();
        const before = p.alice.state();
        await p.alice.add('b');
        equal(await p.evidence(), true);
        equal(await p.evidence({ events: p.alice.texts().slice(0, 1) }), true);
        equal(accounts.foreign.get(p.userId).state.seq, 2);
        const device = p.alice.devices.a;
        const fork = await kit.lib.list.createRecovery({
          state: before,
          issuer: device.deviceId,
          signPrivate: device.keys.signPrivate,
          recovery: p.alice.recovery().payload,
          seed: p.alice.seed(),
        });
        const fake = fork.text.replace('"sig":"', '"sig":"A');
        refused(await p.evidence({ after: 1, events: [fake] }));
        equal(await p.introduce(), true);
        ok(await p.accept());
        const options = {
          token: undefined,
          request: p.request.digest,
          after: 1,
          events: [fork.text],
        };
        refused(await p.evidence(options));
        refused(await accounts.read(p.owner, p), 'account/fork');
        talks.reset();
        refused(await accounts.read(p.owner, p), 'account/fork');
      },
    );

    await t.test('A fork stays until a later invitation', async () => {
      const p = await pair();
      const before = p.alice.state();
      await p.alice.add('b');
      equal(await p.evidence(), true);
      const device = p.alice.devices.a;
      const fork = await kit.lib.list.createRecovery({
        state: before,
        issuer: device.deviceId,
        signPrivate: device.keys.signPrivate,
        recovery: p.alice.recovery().payload,
        seed: p.alice.seed(),
      });
      refused(await p.evidence({ after: 1, events: [fork.text] }));
      equal(accounts.foreign.get(p.userId).fork, true);
      refused(await p.evidence());
      await new Promise((resolve) => {
        setTimeout(resolve, 2);
      });
      const fresh = await invite(p.owner);
      equal(await p.evidence({ token: fresh.token }), true);
      const list = accounts.foreign.get(p.userId);
      equal(list.fork, false);
      equal(list.state.seq, 2);
    });

    await t.test('Only a present key of the list proves a fork', async () => {
      const p = await pair();
      const before = p.alice.state();
      await p.alice.add('b');
      await p.alice.handOver('b');
      equal(await p.evidence(), true);
      const device = p.alice.devices.a;
      const fork = await kit.lib.list.createRecovery({
        state: before,
        issuer: device.deviceId,
        signPrivate: device.keys.signPrivate,
        recovery: p.alice.recovery().payload,
        seed: p.alice.seed(),
      });
      refused(await p.evidence({ after: 1, events: [fork.text] }));
      equal(accounts.foreign.get(p.userId).fork, false);
      equal(guests.lookup(p.userId).seq, 3);
    });

    await t.test(
      'A foreign list grows at the pace of local lists',
      async () => {
        const p = await pair();
        const sent = { after: 0 };
        const push = async () => {
          const texts = p.alice.texts();
          for (let at = sent.after; at < texts.length; at += 16) {
            const events = texts.slice(at, at + 16);
            const done = await p.evidence({ after: at, events });
            if (done !== true) return false;
            sent.after = Math.min(texts.length, at + 16);
          }
          return true;
        };
        let pushed = true;
        for (let round = 0; pushed && round < 12; round++) {
          for (let i = 0; i < 8; i++) {
            await p.alice.add(`x${round}-${i}`, 'storage');
            await p.alice.remove(`x${round}-${i}`);
          }
          pushed = await push();
        }
        equal(pushed, false);
        const list = accounts.foreign.get(p.userId);
        const free = config.accounts.events;
        const most = free + 2 * config.accounts.stock + 1;
        node.assert.ok(list.length <= most, `${list.length}`);
        equal(
          await p.evidence({ after: 0, events: p.alice.texts().slice(0, 16) }),
          true,
        );
        equal(accounts.foreign.get(p.userId).length, list.length);
        const { products } = db.globalstorage;
        const options = {
          entity: 'account-record',
          scope: 'local:foreign-accounts',
        };
        const stored = await products.read(p.userId, options);
        equal(stored.data.length, list.length);
        equal(stored.data.events, undefined);
        equal(await p.introduce(), true);
        const page = ok(
          await accounts.read(p.owner, {
            userId: p.userId,
            after: 20,
            limit: 5,
          }),
        );
        equal(page.events.length, 5);
        equal(page.events[0].seq, 21);
        equal(page.events[0].text, p.alice.texts()[20]);
        equal(page.head.seq, list.length);
      },
    );

    await t.test('Lists without a pair are bounded on the node', async () => {
      const first = await pair();
      const limit = config.guests.waiting;
      config.guests.waiting = accounts.waiting();
      try {
        refused(await first.evidence());
        equal(accounts.foreign.has(first.userId), false);
      } finally {
        config.guests.waiting = limit;
      }
      equal(await first.evidence(), true);
    });

    await t.test(
      'A conditional acceptance waits for the exact answer',
      async () => {
        const alice = await kit.user('here');
        const bob = await kit.user('there');
        const client = await kit.login(alice, 'a');
        const request = await codec.createRequest({
          ...signer(alice, home),
          peer: bob.userId,
          peerHome: away,
        });
        const local = await codec.createAccept({
          ...signer(alice, home),
          request,
          local: true,
        });
        const { conversation } = request.body;
        refused(await talks.request(client, request), 'conversation/invalid');
        ok(
          await talks.request(client, {
            text: request.text,
            local: local.text,
          }),
        );
        equal(talks.established(conversation), false);
        const guest = await challenge();
        const evidence = {
          userId: bob.userId,
          conversation,
          request: request.digest,
          after: 0,
          events: bob.texts(),
        };
        equal(await guests.evidence(guest.client, evidence), true);
        refused(await accounts.read(client, evidence), 'account/missing');
        const answer = await codec.createAccept({
          ...signer(bob, away),
          request,
        });
        const wrong = await codec.createAccept({
          ...signer(bob, away),
          request: { ...request, digest: 'a'.repeat(64) },
        });
        refused(await talks.introduce(guest.client, wrong));
        equal(talks.established(conversation), false);
        equal(await talks.introduce(guest.client, answer), true);
        equal(await talks.introduce(guest.client, answer), true);
        const [item] = ok(await talks.list(client, {})).items;
        equal(item.local, local.text);
        equal(item.accept, answer.text);
      },
    );

    await t.test('Crossed requests keep one verified request', async () => {
      for (const first of [true, false]) {
        const p = await pair(first);
        const author = signer(p.bob, home);
        const request = await codec.createRequest({
          ...author,
          peer: p.userId,
          peerHome: away,
        });
        const local = await codec.createAccept({
          ...author,
          request,
          local: true,
        });
        ok(
          await talks.request(p.owner, {
            text: request.text,
            local: local.text,
          }),
        );
        equal(await p.evidence(), true);
        const wrong = await codec.createRequest({
          ...signer(
            p.alice,
            plain({ ...away, replica: node.crypto.randomUUID() }),
          ),
          peer: p.bob.userId,
          peerHome: home,
          hash: p.hash,
        });
        refused(await p.introduce({ text: wrong.text }));
        if (first) equal(await p.introduce(), true);
        else refused(await p.introduce());
        const item = talks.table.get(p.conversation);
        equal(item.request, first ? p.request.text : request.text);
        equal(talks.active(p.conversation), false);
        equal(talks.invitations.has(p.hash), !first);
        if (first) ok(await p.accept());
      }
    });

    const ready = async (first) => {
      const p = await pair(first);
      await p.alice.add('b');
      await p.alice.add('s', 'storage');
      equal(await p.evidence(), true);
      equal(await p.introduce(), true);
      ok(await p.accept());
      return p;
    };

    const replacement = async (p, link, origin = away) => {
      const request = await codec.createRequest({
        ...signer(p.alice, origin),
        peer: p.bob.userId,
        peerHome: home,
        hash: link.hash,
      });
      const send = () => p.introduce({ text: request.text, token: link.token });
      const accept = async () =>
        talks.accept(
          p.owner,
          await codec.createAccept({
            ...signer(p.bob, home),
            request,
          }),
        );
      return { request, send, accept };
    };

    await t.test('A fresh link replaces only its own pair', async () => {
      const p = await ready();
      const old = await invite(p.owner);
      ok(await p.policy('remove', 0));
      refused(await (await replacement(p, old)).send());
      const link = await invite(p.owner);
      refused(await p.introduce(link));
      const fresh = await replacement(p, link);
      equal(await fresh.send(), true);
      equal(await fresh.send(), true);
      equal(talks.active(p.conversation), false);
      ok(await fresh.accept());
      equal(talks.active(p.conversation), true);
      refused(await p.introduce());
      const another = await invite(p.owner);
      refused(await p.introduce(another));
      const stranger = await pair();
      refused(await stranger.introduce(another));
      const ask = await codec.createRequest({
        ...signer(stranger.alice, away),
        peer: p.bob.userId,
        peerHome: home,
        hash: another.hash,
      });
      equal(
        await stranger.evidence({
          ...another,
          conversation: ask.body.conversation,
        }),
        true,
      );
      equal(await stranger.introduce({ ...another, text: ask.text }), true);
      equal(talks.active(ask.body.conversation), false);
      equal(talks.table.get(p.conversation).request, fresh.request.text);
    });

    await t.test('A guest cannot introduce a policy', async () => {
      const p = await ready();
      const policy = await codec.createPolicy({
        ...signer(p.alice, away),
        kind: 'remove',
        prior: 0,
        request: p.request,
      });
      refused(await talks.introduce(p.client, policy));
      equal(talks.active(p.conversation), true);
    });

    const outgoing = async (p, peerHome = away) => {
      const hash = node.crypto.randomBytes(32).toString('base64url');
      const author = signer(p.bob, home);
      const request = await codec.createRequest({
        ...author,
        peer: p.userId,
        peerHome,
        hash,
      });
      const local = await codec.createAccept({
        ...author,
        request,
        local: true,
      });
      const answer = await codec.createAccept({
        ...signer(p.alice, peerHome),
        request,
      });
      const send = (claim = hash) =>
        talks.request(p.owner, {
          text: request.text,
          local: local.text,
          hash: claim,
        });
      return { request, send, answer, hash };
    };

    await t.test('Only a removed pair can change homes', async () => {
      const moved = plain({ ...away, endpoint: 'https://moved.example' });
      const p = await ready();
      const first = await replacement(p, await invite(p.owner), moved);
      refused(await first.send());
      const next = await outgoing(p, moved);
      refused(await next.send(), 'conversation/exists');
      ok(await p.policy('remove', 0));
      ok(await next.send());
      ok(await talks.drop(p.owner, { conversation: p.conversation }));
      const fresh = await replacement(p, await invite(p.owner), moved);
      equal(await fresh.send(), true);
      ok(await fresh.accept());
      equal(talks.active(p.conversation), true);
    });

    await t.test(
      'Dropping a crossed request leaves its link spent',
      async () => {
        const p = await ready(true);
        ok(await p.policy('remove', 0));
        const link = await invite(p.owner);
        const fresh = await replacement(p, link);
        ok(await (await outgoing(p)).send());
        talks.reset();
        equal(await fresh.send(), true);
        equal(talks.invitations.has(link.hash), false);
        ok(await talks.drop(p.owner, { conversation: p.conversation }));
        refused(await fresh.send());
        equal(talks.active(p.conversation), false);
      },
    );

    await t.test(
      'A refused or dropped request keeps the accepted pair',
      async () => {
        const p = await ready();
        const before = ok(await talks.list(p.owner, {}));
        const next = await outgoing(p);
        ok(await next.send());
        talks.reset();
        equal(ok(await next.send()).status, 'duplicate');
        equal(talks.active(p.conversation), true);
        refused(await talks.introduce(p.client, (await outgoing(p)).answer));
        equal(talks.active(p.conversation), true);
        ok(await talks.drop(p.owner, { conversation: p.conversation }));
        refused(await talks.introduce(p.client, next.answer));
        node.assert.deepStrictEqual(ok(await talks.list(p.owner, {})), before);
        const fresh = await outgoing(p);
        ok(await fresh.send());
        const stale = {
          conversation: p.conversation,
          request: next.request.digest,
        };
        refused(await talks.drop(p.owner, stale), 'conversation/exists');
        equal(await talks.introduce(p.client, fresh.answer), true);
        equal(await talks.introduce(p.client, fresh.answer), true);
        equal(talks.table.get(p.conversation).request, fresh.request.text);
        refused(await next.send(fresh.hash), 'conversation/exists');
      },
    );

    await t.test('Only unblock can lift a block', async () => {
      const p = await ready();
      ok(await p.policy('block', 0));
      const link = await invite(p.owner);
      refused(await p.evidence(link));
      refused(await (await replacement(p, link)).send());
      refused(await (await outgoing(p)).send(), 'guest/unavailable');
      refused(await p.policy('remove', 1), 'conversation/exists');
      ok(await p.policy('unblock', 1));
      equal(talks.active(p.conversation), true);
    });

    const response = async (p, issued, options = {}) => {
      const device = p.alice.devices[options.label ?? 'a'];
      const { seq, head } = p.alice.state();
      const { challenge, client } = issued;
      const channel = await session.channelOf(
        protocol,
        options.channel ?? client,
        challenge,
      );
      const guest = plain({
        conversation: p.conversation,
        head,
        peer: p.bob.userId,
        replica,
        seq,
        ...options.guest,
      });
      const answer = await protocol.answerChallenge({
        challenge,
        channel,
        keys: { deviceId: device.deviceId, ...device.keys },
        descriptor: await session.descriptorOf(device),
        userId: p.userId,
        guest,
      });
      return { response: answer.text };
    };
    const login = async (p, options = {}) => {
      const issued = await challenge(options.origin);
      const args = await response(p, issued, options);
      const reply = await auth.authenticate(issued.client, args);
      return { ...issued, args, reply };
    };
    const check = (client, name, args) => {
      const [unit, method] = name.split('/');
      return admission.check({ client }, { unit, method }, args);
    };

    await t.test(
      'Guest proofs bind channel, origin, replica, device and head',
      async () => {
        const p = await ready();
        const wrong = [
          { channel: p.client },
          { origin: away.endpoint },
          { guest: { replica: away.replica } },
          { label: 's' },
          { guest: { head: p.userId, seq: 1 } },
        ];
        for (const options of wrong) refused((await login(p, options)).reply);
        const issued = await challenge();
        const args = await response(p, issued);
        const stranger = session.createClient('10.0.64.250');
        connections.push(stranger);
        refused(await auth.authenticate(stranger, args));
        equal(auth.table.count(issued.client), 1);
        const bad = await response(p, issued, { channel: p.client });
        refused(await auth.authenticate(issued.client, bad));
        refused(await auth.authenticate(issued.client, args));
        const { client, reply, args: given } = await login(p);
        equal(Object.keys(ok(reply)).join(), 'sessionId');
        equal(auth.principal(client), null);
        equal(auth.sessions.has(p.userId), false);
        refused(await auth.authenticate(client, given));
        equal(guests.access(client, 'chats/mark', p.chat).userId, p.userId);
        equal(guests.access(client, 'chats/mark', 'chat:open:other'), null);
        const gone = await login(p, { label: 'b' });
        ok(gone.reply);
        node.assert.ok(gone.client.session);
        const removed = await p.alice.remove('b');
        equal(
          await p.evidence({
            token: undefined,
            request: p.request.digest,
            after: 3,
            events: [removed],
          }),
          true,
        );
        equal(guests.sessions.has(gone.client), false);
        equal(gone.client.session, null);
        refused((await login(p, { label: 'b' })).reply);
        ok((await login(p)).reply);
      },
    );

    await t.test(
      'Guest admission precedes every method including open reads',
      async () => {
        const p = await ready();
        const { client, reply } = await login(p);
        ok(reply);
        const allowed = [
          'signal/send',
          'chats/append',
          'chats/have',
          'chats/mark',
          'blob/transfer',
          'call/start',
          'call/join',
          'call/signal',
          'call/update',
          'call/ping',
          'call/leave',
          'call/end',
          'globalstorage/prepare',
          'globalstorage/writeRanges',
          'globalstorage/finish',
        ];
        const endpoint = `${p.alice.devices.a.deviceId}:here`;
        const call = kit.randomId();
        const member = { client, peer: p.userId, endpoint };
        const participants = new Map([[endpoint, member]]);
        const state = { chat: p.chat, host: p.userId, participants };
        domain.call.calls.set(call, state);
        const args = {
          call,
          chat: p.chat,
          scope: p.chat,
          mode: 'write',
          endpoint,
          from: endpoint,
          to: p.bob.userId,
          data: { protocol: 'xxii:mesh', kind: 'knock' },
        };
        for (const name of [...admission.methods.keys(), 'other/new']) {
          if (allowed.includes(name)) continue;
          equal(
            (await check(client, name, args))?.code,
            'guest/unavailable',
            name,
          );
        }
        for (const name of allowed) {
          if (name.startsWith('globalstorage/')) {
            refused(await check(client, name, args));
          } else {
            equal(await check(client, name, args), null, name);
            refused(
              await check(client, name, {
                ...args,
                chat: 'other',
                scope: 'other',
              }),
            );
          }
        }
        domain.call.calls.delete(call);
        refused(await check(client, 'call/end', args));
        refused(await check(client, 'call/join', args));
        refused(
          await check(client, 'chats/have', { ...args, userId: p.bob.userId }),
        );
        refused(
          await check(client, 'blob/transfer', { ...args, mode: 'read' }),
        );
        refused(
          await check(client, 'call/start', { ...args, endpoint: 'other' }),
        );
        refused(await check(client, 'signal/send', { ...args, to: p.userId }));
        refused(
          await domain.chats.access(
            client,
            domain.chats.chatOf(p.chat),
            'write',
          ),
        );
      },
    );

    const { chats } = domain;
    const delivery = async () => {
      const p = await ready();
      const { alice, bob, chat, owner } = p;
      const { client, reply } = await login(p);
      ok(reply);
      const keys = await kit.keysFor(alice, 'b', chat, [alice, bob]);
      const seal = (user, fields = {}, label = 'a') =>
        kit.seal(user, label, keys.key, {
          scope: chat,
          type: 'message',
          body: kit.message('hello'),
          ...fields,
        });
      const append = (who, ...ops) => chats.append(who, { chat, ops });
      const outcomes = async (who, ...ops) =>
        ok(await append(who, ...ops))
          .results.map((r) => r.code || r.status)
          .join();
      ok(await chats.subscribe(owner));
      return { ...p, guest: client, keys, seal, append, outcomes };
    };

    const pairOf = (text) => [
      kit.entry.readEntry(text).header.opId,
      node.crypto.hash('sha256', text),
    ];

    await t.test(
      'Only own signed texts and results pass as guest',
      async () => {
        const p = await delivery();
        const { guest, keys, chat, alice, bob, seal, append, owner } = p;
        const opId = kit.randomId();
        const text = await seal(alice, { opId }, 'b');
        const changed = await seal(alice, { opId });
        const reply = ok(await append(guest, keys.text, text, changed, text));
        node.assert.deepStrictEqual(reply, {
          results: [
            { status: 'stored', code: '' },
            { status: 'stored', code: '' },
            { status: 'refused', code: 'chats/conflict' },
            { status: 'duplicate', code: '' },
          ],
        });
        equal(
          await p.outcomes(guest, changed, text),
          'chats/conflict,duplicate',
        );
        const other = await seal(bob);
        equal(await p.outcomes(owner, other), 'stored');
        refused(await append(guest, other));
        refused(await chats.append(guest, { chat: 'other', ops: [] }));
        refused(await append(guest), 'chats/invalid');
        refused(await append(guest, ...Array(65).fill(text)), 'chats/size');
        refused(await append(guest, '💬'.repeat(65537)), 'chats/size');
        const bad = await seal(alice, {
          signPrivate: bob.devices.a.keys.signPrivate,
        });
        const storage = await seal(alice, {}, 's');
        const file = await seal(alice, { blobs: ['a'.repeat(64)] });
        const wrong = await kit.keysFor(alice, 'a', chat, [alice]);
        const scope = (await kit.found(alice, 'a', { mode: 'open' })).text;
        equal(
          await p.outcomes(guest, '{}', scope, storage, bad, file, wrong.text),
          'entry/version,entry/scope,entry/denied,' +
            'entry/signature,entry/blobs,keys/members',
        );
        const page = ok(await chats.read(owner, { chat }));
        equal(page.head.seq, 3);
        equal(page.entries[1].prev, page.entries[0].hash);
        equal(page.entries[1].content.op, text);
        node.assert.ok(page.entries[1].period > 0);
        equal(owner.events.at(-1).name, 'chats/head');
        equal(guest.events.length, 0);
      },
    );

    await t.test('The local contact relays a foreign signature', async () => {
      const p = await delivery();
      const { guest, owner, chat, alice, bob, seal, keys, outcomes } = p;
      const text = await seal(alice);
      const bad = await seal(alice, {
        signPrivate: bob.devices.a.keys.signPrivate,
      });
      equal(
        await outcomes(owner, keys.text, text, bad),
        'stored,stored,entry/signature',
      );
      equal(await outcomes(guest, text), 'duplicate');
      const hint = ok(await chats.keys(owner, { chat }));
      equal(hint.members.length, 2);
      equal(hint.key.commit, keys.key.commit);
      const stranger = await kit.login(await kit.user('outsider'), 'a');
      refused(await p.append(stranger, text), 'chats/forbidden');
      const removed = await seal(alice, {}, 'b');
      const event = await alice.remove('b');
      equal(
        await p.evidence({
          token: undefined,
          request: p.request.digest,
          after: 3,
          events: [event],
        }),
        true,
      );
      equal(
        await outcomes(owner, removed, await seal(bob)),
        'entry/denied,entry/key',
      );
      equal(ok(await chats.keys(owner, { chat })).key.stale, true);
      ok(await p.policy('block', 0));
      refused(await p.append(owner, text), 'admission/required');
      refused(await p.append(guest, text));
      ok(await chats.read(owner, { chat }));
    });

    await t.test('A lost session gets no contact keys', async () => {
      const { owner, chat } = await delivery();
      const { pair } = chats;
      const restore = session.patch(chats, {
        async pair(ctx) {
          const records = await pair(ctx);
          auth.close(owner, 'expired');
          return records;
        },
      });
      try {
        refused(await chats.keys(owner, { chat }), 'auth/required');
      } finally {
        restore();
      }
    });

    await t.test(
      'A guest can report only one failed key per hour',
      async () => {
        const { guest, owner, alice, bob, chat, outcomes } = await delivery();
        const pair = [alice, bob];
        const first = await kit.keysFor(bob, 'a', chat, pair);
        const second = await kit.keysFor(bob, 'a', chat, pair);
        equal(await outcomes(owner, first.text, second.text), 'stored,stored');
        const commits = [first.key.commit, second.key.commit].sort();
        const report = (id) => kit.keysFor(alice, 'a', chat, pair, id);
        const broken = await report(commits[0]);
        const again = await report(commits[1]);
        equal(
          await outcomes(guest, broken.text, again.text),
          'stored,keys/fresh',
        );
        equal(await outcomes(guest, again.text), 'keys/fresh');
        const preferred = [commits[1], broken.key.commit].sort()[0];
        equal(ok(await chats.keys(owner, { chat })).key.commit, preferred);
      },
    );

    await t.test('Have matches only own exact signed bytes', async () => {
      const { guest, owner, alice, bob, chat, keys, seal, outcomes } =
        await delivery();
      const own = await seal(alice);
      const other = await seal(bob);
      equal(
        await outcomes(owner, keys.text, own, other),
        'stored,stored,stored',
      );
      const a = pairOf(own);
      const b = pairOf(other);
      const wrong = [a[0], b[1]];
      const missing = [kit.randomId(), a[1]];
      const have = (who, ops) => chats.have(who, { chat, ops });
      for (const [who, pair] of [
        [guest, a],
        [owner, b],
      ]) {
        const reply = ok(await have(who, [wrong, missing, a, b, a]));
        node.assert.deepStrictEqual(reply, { ops: [pair[0]] });
        for (const ops of [
          [],
          [a[0]],
          [[a[0], 'F'.repeat(64)]],
          [['x', a[1]]],
          [[...a, 1]],
        ]) {
          refused(await have(who, ops), 'chats/invalid');
        }
        refused(await have(who, Array(65).fill(a)), 'chats/size');
      }
      refused(await chats.have(guest, { chat: 'other', ops: [a] }));
    });

    await t.test('A guest marks by the operation at this node', async () => {
      const { guest, owner, alice, bob, chat, keys, seal, outcomes } =
        await delivery();
      const a = await seal(alice);
      const b = await seal(bob);
      equal(await outcomes(owner, keys.text, b, a), 'stored,stored,stored');
      const mark = (op) => chats.mark(guest, { chat, op });
      refused(await mark(kit.randomId()), 'entry/target');
      refused(await chats.mark(guest, { chat, seq: 3 }), 'chats/invalid');
      refused(
        await chats.mark(owner, { chat, op: pairOf(a)[0] }),
        'chats/invalid',
      );
      equal(await mark(pairOf(a)[0]), true);
      equal(await mark(pairOf(a)[0]), true);
      equal(await mark(pairOf(b)[0]), true);
      const { userId } = alice;
      node.assert.deepStrictEqual(await chats.readOf(chat, userId), {
        seq: 3,
        shown: 2,
      });
      const heard = owner.events.filter((event) => event.name === 'chats/mark');
      equal(heard.length, 1);
      node.assert.deepStrictEqual(heard[0].data, { chat, userId, seq: 3 });
      equal(guest.events.length, 0);
    });

    await t.test(
      'Concurrent earlier marks cannot lose a later mark',
      async () => {
        const { guest, owner, alice, chat, keys, seal, outcomes } =
          await delivery();
        const texts = await Promise.all(
          Array.from({ length: 4 }, () => seal(alice)),
        );
        await outcomes(owner, keys.text, ...texts);
        const { products } = db.globalstorage;
        const set = products.set.bind(products);
        let seq = 0;
        const restore = session.patch(products, {
          async set(entity, scope, userId, data, options) {
            if (entity === 'chat-read' && scope === chat && seq < 4) {
              seq++;
              await set(
                entity,
                scope,
                userId,
                { seq, shown: seq - 1 },
                options,
              );
              return false;
            }
            return set(entity, scope, userId, data, options);
          },
        });
        try {
          const [op] = pairOf(texts.at(-1));
          equal(await chats.mark(guest, { chat, op }), true);
          equal((await chats.readOf(chat, alice.userId)).seq, 5);
        } finally {
          restore();
        }
      },
    );

    await t.test(
      'A file needs every proof under the foreign author',
      async () => {
        const { alice, bob, guest, owner, seal, keys, outcomes, chat } =
          await delivery();
        const opId = kit.randomId();
        const stage = async (user, data) => {
          const bytes = Buffer.from(data);
          const size = bytes.length;
          const draft = await db.globalstorage.storage.binary.open({
            namespace: 'files',
            size,
          });
          try {
            await draft.write(bytes, 0);
            const binary = await draft.seal();
            await domain.blobs.stage(chat, opId, binary, user.userId);
            return binary.digest;
          } finally {
            await draft.close();
          }
        };
        const digest = await stage(bob, 'manifest');
        const text = await seal(alice, { opId, blobs: [digest], parts: 2 });
        equal(await outcomes(guest, keys.text, text), 'stored,entry/blobs');
        await stage(alice, 'manifest');
        equal(await outcomes(owner, text), 'entry/blobs');
        await stage(alice, 'chunk');
        equal(await outcomes(guest, text), 'stored');
      },
    );

    await t.test(
      'A signer can be removed while the session survives',
      async () => {
        const p = await delivery();
        const { guest, alice, chat, keys, outcomes, seal } = p;
        equal(await outcomes(guest, keys.text), 'stored');
        const text = await seal(alice, {}, 'b');
        const { effects } = chats;
        const restore = session.patch(chats, {
          async effects(...args) {
            await effects(...args);
            restore();
            const removed = await alice.remove('b');
            equal(
              await p.evidence({
                token: undefined,
                request: p.request.digest,
                after: 3,
                events: [removed],
              }),
              true,
            );
          },
        });
        try {
          equal(await outcomes(guest, text), 'entry/denied');
          equal((await chats.logOf(chat).head()).seq, 1);
        } finally {
          restore();
        }
      },
    );

    await t.test(
      'The same guest session must survive every lookup',
      async () => {
        for (const method of ['mark', 'have']) {
          const { guest, owner, chat, keys, outcomes, userId } =
            await delivery();
          equal(await outcomes(owner, keys.text), 'stored');
          const pair = pairOf(keys.text);
          const { logOf } = chats;
          const restore = session.patch(chats, {
            logOf(scope) {
              const log = logOf(scope);
              const find = log.find.bind(log);
              log.find = async (op) => {
                const entry = await find(op);
                guests.sessions.get(guest).sessionId = kit.randomId();
                return entry;
              };
              return log;
            },
          });
          try {
            refused(
              await chats[method](guest, { chat, op: pair[0], ops: [pair] }),
            );
            equal((await chats.readOf(chat, userId)).seq, 0);
          } finally {
            restore();
          }
        }
      },
    );

    await t.test('A deletion can arrive before its own target', async () => {
      const { guest, owner, alice, bob, chat, keys, seal, outcomes } =
        await delivery();
      const log = chats.logOf(chat);
      const target = kit.randomId();
      const op = (type, id = target) =>
        seal(alice, { type, target: id, body: { at: 1 } });
      const deletion = await op('delete');
      const edit = await seal(alice, {
        type: 'edit',
        target,
        body: { content: 'new', edited: 1 },
      });
      equal(
        await outcomes(guest, keys.text, edit, deletion),
        'stored,entry/target,stored',
      );
      equal((await log.find(pairOf(deletion)[0])).seq, 2);
      const message = await seal(alice, { opId: target });
      equal(
        await outcomes(owner, message, edit, await op('restore')),
        'stored,entry/deleted,entry/type',
      );
      const state = async (id) =>
        ok(await chats.state(owner, { chat, targets: [id] })).states[0];
      const gone = await state(target);
      equal(gone.seq, 3);
      equal(gone.deleted, 2);
      equal(gone.deletedBy, alice.userId);
      const page = ok(await chats.read(owner, { chat }));
      equal(page.entries[2].erased, true);
      equal(page.entries[2].content, null);
      equal(
        (
          await npm.globalstorage.verifyEntries(page.entries, {
            hash: page.head.hash,
          })
        ).valid,
        true,
      );
      equal(
        await outcomes(guest, message, await seal(alice, { opId: target })),
        'duplicate,duplicate',
      );
      equal(
        ok(await chats.have(guest, { chat, ops: [pairOf(message)] })).ops
          .length,
        0,
      );
      node.assert.ok(gone.due > (await log.find(pairOf(deletion)[0])).period);
      const id = kit.randomId();
      equal(await outcomes(guest, await op('delete', id)), 'stored');
      equal(await outcomes(owner, await seal(bob, { opId: id })), 'stored');
      equal((await state(id))?.deleted ?? 0, 0);
      const other = kit.randomId();
      const first = await seal(alice, { opId: other });
      equal(
        await outcomes(guest, first, await op('delete', other)),
        'stored,stored',
      );
      const stored = await log.find(other);
      const until = await log.restoreUntil(stored.seq);
      node.assert.ok(until > stored.period);
      equal((await state(other)).due, until + config.chats.grace);
    });

    await t.test('A deleted profile stays gone on replay', async () => {
      const { guest, owner, alice, chat, keys, seal, append } =
        await delivery();
      const opId = kit.randomId();
      const remove = await seal(alice, {
        type: 'delete',
        target: opId,
        body: { at: 1 },
      });
      const profile = await seal(alice, {
        type: 'profile',
        opId,
        body: { picture: null },
        seen: 8,
      });
      const restore = session.patch(chats, {
        async commit() {
          throw new Error('Crash before commit');
        },
      });
      try {
        refused(
          await append(guest, keys.text, remove, profile),
          'chats/invalid',
        );
      } finally {
        restore();
      }
      const { states } = ok(
        await chats.state(owner, { chat, targets: [opId] }),
      );
      equal(states[0].deleted, 2);
      const older = await seal(alice, {
        type: 'profile',
        body: { picture: null },
        seen: 3,
      });
      ok(await append(guest, older));
      const users = [alice.userId];
      equal(ok(await chats.authors(owner, { chat, users })).profiles.length, 0);
    });

    await t.test('A lost session interrupts indexes and events', async () => {
      const { chat, guest, owner, append, keys } = await delivery();
      const { setAll } = chats;
      const restore = session.patch(chats, {
        async setAll(...args) {
          await setAll(...args);
          guests.sessions.get(guest).sessionId = kit.randomId();
        },
      });
      try {
        refused(await append(guest, keys.text));
        equal(await chats.metaOf({ scope: chat }), 0);
        equal(
          owner.events.some((item) => item.name === 'chats/head'),
          false,
        );
      } finally {
        restore();
      }
      equal(ok(await chats.keys(owner, { chat })).key.commit, keys.key.commit);
    });

    await t.test('A failed save waits for the saves beside it', async () => {
      const { chat, guest, append, keys, seal, alice } = await delivery();
      ok(await append(guest, keys.text));
      const remove = () => {
        const target = kit.randomId();
        return seal(alice, { type: 'delete', target, body: { at: 1 } });
      };
      const { saveState } = chats;
      let started = 0;
      let finished = 0;
      const restore = session.patch(chats, {
        async saveState(...args) {
          if (++started === 1) throw new Error('No space');
          await new Promise((resolve) => {
            setTimeout(resolve, 50);
          });
          await saveState(...args);
          finished++;
        },
      });
      try {
        const texts = [await remove(), await remove()];
        refused(await append(guest, ...texts), 'chats/invalid');
        equal(started, 2);
        equal(finished, 1);
        equal(await chats.metaOf({ scope: chat }), 1);
      } finally {
        restore();
      }
      ok(await append(guest, await seal(alice)));
      equal(await chats.metaOf({ scope: chat }), 4);
    });

    await t.test('A block in the chat queue stops a guest write', async () => {
      const { chat, guest, keys, append, policy, owner } = await delivery();
      const { serial } = chats;
      let entered = false;
      const restore = session.patch(chats, {
        serial(scope, task) {
          if (scope !== chat) return serial(scope, task);
          return serial(scope, async () => {
            entered = true;
            ok(await policy('block', 0));
            return task();
          });
        },
      });
      try {
        refused(await append(guest, keys.text));
        equal(entered, true);
        equal((await chats.logOf(chat).head()).seq, 0);
        equal(
          owner.events.some((item) => item.name === 'chats/head'),
          false,
        );
      } finally {
        restore();
      }
    });

    await t.test(
      'A block, withdrawal and disconnect end access and grants',
      async () => {
        const p = await ready();
        const { client, reply } = await login(p);
        const signal = auth.permissionSignal(client, ok(reply).sessionId);
        equal(signal.aborted, false);
        const { permissions } = db.globalstorage;
        const rule = { namespace: 'files', write: true };
        const token = permissions.grant([rule], {
          client,
          signal,
          requireUpload: true,
        });
        domain.blobs.tokens.add(token);
        const reference = {
          namespace: 'files',
          hash: 'sha256',
          digest: 'a'.repeat(64),
          size: 3,
        };
        try {
          const upload = { token, reference };
          const other = await login(p);
          ok(other.reply);
          const release = { mode: 'release', token };
          equal(await check(client, 'blob/transfer', release), null);
          refused(await check(other.client, 'blob/transfer', release));
          for (const name of ['prepare', 'writeRanges', 'finish']) {
            const method = `globalstorage/${name}`;
            equal(await check(client, method, upload), null);
            refused(await check(other.client, method, upload));
          }
          ok(await p.policy('block', 0));
          equal(guests.sessions.has(other.client), false);
          equal(signal.aborted, true);
          refused(
            await p.evidence({ token: undefined, request: p.request.digest }),
          );
          node.assert.throws(() => permissions.use(token, { client }));
          refused(await check(client, 'auth/session', {}));
          refused((await login(p)).reply);
          refused((await login(await pair())).reply);
          ok(await p.policy('unblock', 1));
          const again = await login(p);
          ok(again.reply);
          again.client.close();
          equal(guests.sessions.has(again.client), false);
          const last = await login(p);
          ok(last.reply);
          await kit.decide(p.bob, 'withdraw');
          equal(guests.sessions.has(last.client), false);
          refused((await login(p)).reply);
        } finally {
          domain.blobs.tokens.delete(token);
          permissions.revoke(token);
        }
      },
    );

    await t.test(
      'A change during signature checks prevents sign-in',
      async () => {
        const p = await ready();
        const issued = await challenge();
        const args = await response(p, issued);
        const restore = session.patch(issued.client, {
          async exportBinding(...args) {
            restore();
            await p.policy('block', 0);
            return issued.client.exportBinding(...args);
          },
        });
        refused(await auth.authenticate(issued.client, args));
        equal(guests.sessions.has(issued.client), false);
      },
    );

    await t.test(
      'Addresses share the evidence and introduction rate',
      async () => {
        const p = await pair();
        const restore = session.patch(config.guests, { introductions: 1 });
        try {
          equal(await p.evidence(), true);
          const other = await challenge(ORIGIN, p.client.source);
          refused(
            await talks.introduce(other.client, {
              token: p.token,
              text: p.request.text,
            }),
          );
          equal(
            await talks.introduce((await challenge()).client, {
              token: p.token,
              text: p.request.text,
            }),
            true,
          );
          const introduce = async (source) => {
            const { client } = await challenge(ORIGIN, source);
            return talks.introduce(client, {
              token: p.token,
              text: p.request.text,
            });
          };
          equal(await introduce('2001:db8:64:1::1'), true);
          refused(await introduce('2001:db8:64:1::2'));
          equal(await introduce('2001:db8:64:2::1'), true);
        } finally {
          restore();
        }
      },
    );

    await t.test(
      'Connection limits and idle expiry release their places',
      async () => {
        const p = await ready();
        const first = await login(p);
        ok(first.reply);
        for (const key of ['account', 'destination', 'total']) {
          const limit = key === 'total' ? guests.sessions.size : 1;
          const restore = session.patch(config.guests, { [key]: limit });
          try {
            refused((await login(p)).reply);
          } finally {
            restore();
          }
        }
        const current = guests.sessions.get(first.client);
        current.usedAt -= config.auth.idle;
        refused(await check(first.client, 'chats/mark', { chat: p.chat }));
        equal(current.signal.aborted, true);
        ok((await login(p)).reply);
      },
    );

    await t.test(
      'Rates charge the account and the destination after authorization',
      async () => {
        const p = await ready();
        const first = await login(p);
        const next = await login(p);
        const endpoint = `${p.alice.devices.a.deviceId}:here`;
        const args = {
          endpoint,
          chat: p.chat,
          scope: p.chat,
          to: p.bob.userId,
          data: { protocol: 'xxii:mesh', kind: 'knock' },
          ops: ['1', '2'],
        };
        const restore = session.patch(config.guests, {
          signals: 1,
          rings: 1,
          append: 2,
          have: 1,
          mark: 1,
        });
        try {
          for (const method of [
            'signal/send',
            'call/start',
            'chats/append',
            'chats/have',
            'chats/mark',
          ]) {
            refused(
              await check(first.client, method, { ...args, chat: 'other' }),
            );
            equal(await check(first.client, method, args), null);
            const [unit] = method.split('/');
            refused(await check(next.client, method, args), `${unit}/rate`);
          }
          const alice = await kit.user('another');
          const { userId } = alice;
          const { token, hash } = await invite(p.owner);
          const request = await codec.createRequest({
            ...signer(alice, away),
            peer: p.bob.userId,
            peerHome: home,
            hash,
          });
          const { conversation } = request.body;
          const given = {
            userId,
            conversation,
            token,
            after: 0,
            events: alice.texts(),
          };
          equal(await guests.evidence(p.client, given), true);
          equal(
            await talks.introduce(p.client, { token, text: request.text }),
            true,
          );
          ok(
            await talks.accept(
              p.owner,
              await codec.createAccept({ ...signer(p.bob, home), request }),
            ),
          );
          const other = await login({
            alice,
            userId,
            conversation,
            bob: p.bob,
          });
          ok(other.reply);
          const limited = session.patch(config.guests, { multiplier: 1 });
          try {
            refused(
              await check(other.client, 'chats/have', {
                chat: `direct:${conversation}`,
              }),
              'chats/rate',
            );
          } finally {
            limited();
          }
        } finally {
          restore();
        }
      },
    );

    await t.test(
      'An upload cannot outlast a change during its grant check',
      async () => {
        const p = await ready();
        const { client, reply } = await login(p);
        const signal = auth.permissionSignal(client, ok(reply).sessionId);
        const { permissions } = db.globalstorage;
        const resource = async () => {
          ok(await p.policy('remove', 0));
          return true;
        };
        const rule = { namespace: 'files', write: true };
        const token = permissions.grant([rule], {
          client,
          resource,
          signal,
          requireUpload: true,
        });
        domain.blobs.tokens.add(token);
        const reference = {
          namespace: 'files',
          hash: 'sha256',
          digest: 'b'.repeat(64),
          size: 7,
        };
        try {
          refused(
            await check(client, 'globalstorage/writeRanges', {
              token,
              reference,
            }),
          );
          equal(signal.aborted, true);
          refused((await login(p)).reply);
          refused(
            await p.evidence({ token: undefined, request: p.request.digest }),
          );
        } finally {
          domain.blobs.tokens.delete(token);
          permissions.revoke(token);
        }
      },
    );

    await t.test(
      'Failure to clean up a spent invitation cannot revive it',
      async () => {
        const p = await pair();
        equal(await p.evidence(), true);
        const { storage } = db.globalstorage;
        const restore = session.patch(storage, {
          async evict() {
            throw new Error('interrupted');
          },
        });
        try {
          await p.introduce();
        } finally {
          restore();
        }
        refused(await p.evidence());
        talks.reset();
        equal(await p.introduce(), true);
        refused(await p.evidence());
      },
    );

    await t.test(
      'A challenge may expire while binding is checked',
      async () => {
        const p = await ready();
        const restore = session.patch(config.auth, { ttl: 35 });
        try {
          const issued = await challenge();
          const args = await response(p, issued);
          const binding = issued.client.exportBinding;
          issued.client.exportBinding = async (...args) => {
            await new Promise((resolve) => {
              setTimeout(resolve, 50);
            });
            return binding(...args);
          };
          refused(await auth.authenticate(issued.client, args));
        } finally {
          restore();
        }
      },
    );

    await t.test('A protected connection carries only guest RPC', async () => {
      const p = await pair();
      const { host, port } = application.server;
      const target = `ws://${host || '127.0.0.1'}:${port}/`;
      const verify = async ({ key }) => {
        const { exportKey, digest } = npm.globalstorage;
        const pem = await exportKey(key, 'pem');
        const actual = await digest('xxii:node:key:1', pem);
        return actual === fingerprint;
      };
      const protection = { session: 'required', verify };
      const client = metarhia.metacom.Metacom.create(target, { protection });
      try {
        await client.open();
        await client.load(
          'auth',
          'protected',
          'presence',
          'chats',
          'account',
          'periods',
        );
        const api = client.api.auth;
        const issued = await api.challenge({
          protocol: 1,
          suite: 'xxii-md-v1',
          origin: ORIGIN,
          nonce: node.crypto.randomUUID(),
        });
        const denied = { code: 'guest/unavailable' };
        await node.assert.rejects(api.session({}), denied);
        const { userId, conversation, token } = p;
        const events = p.alice.texts();
        equal(
          await api.evidence({ userId, conversation, after: 0, events, token }),
          true,
        );
        const text = p.request.text;
        equal(await client.api.protected.introduce({ text, token }), true);
        ok(await p.accept());
        const args = await response(p, { client, challenge: issued.challenge });
        const reply = await api.authenticate(args);
        equal(Object.keys(reply).join(), 'sessionId');
        equal(reply.sessionId, issued.node.sessionId);
        for (const method of [
          'read',
          'find',
          'heads',
          'keys',
          'authors',
          'files',
          'state',
          'members',
          'pins',
          'roster',
          'subscribe',
          'catalogue',
          'list',
        ]) {
          await node.assert.rejects(
            client.api.chats[method]({ chat: p.chat }),
            denied,
          );
        }
        await node.assert.rejects(
          client.api.account.read({ userId: p.bob.userId }),
          denied,
        );
        await node.assert.rejects(client.api.account.subscribe({}), denied);
        await node.assert.rejects(
          client.api.protected.conversations({}),
          denied,
        );
        await node.assert.rejects(client.api.periods.subscribe({}), denied);
        await node.assert.rejects(
          client.api.periods.prove({ chat: p.chat, seq: 1 }),
          denied,
        );
        await node.assert.rejects(
          client.api.chats.mark({ chat: p.chat, op: kit.randomId() }),
          { code: 'entry/target' },
        );
        const large = { chat: p.chat, op: 'x'.repeat(300 * 1024) };
        await node.assert.rejects(client.api.chats.mark(large), {
          code: 'chats/invalid',
        });
        await node.assert.rejects(api.authenticate(args), denied);
        await node.assert.rejects(
          client.api.presence.list({ scope: p.chat }),
          denied,
        );
      } finally {
        client.close();
      }
    });

    await t.test(
      'Wrong signatures consume the proof, oversized or malformed texts do not',
      async () => {
        const p = await ready();
        const issued = await challenge();
        const { client } = issued;
        const args = await response(p, issued);
        const answer = (response) => auth.authenticate(client, { response });
        refused(await answer('💬'.repeat(16385)));
        refused(await answer(` ${args.response}`));
        equal(auth.table.count(client), 1);
        const sig = JSON.parse(args.response).sig;
        const wrong = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
        refused(await answer(args.response.replace(sig, wrong)));
        equal(auth.table.count(client), 0);
        refused(await auth.authenticate(client, args));
        const other = await challenge();
        const valid = await response(p, other);
        const descriptor = JSON.parse(valid.response).descriptor;
        const forged = valid.response.replace(descriptor.name, 'somebody');
        refused(await auth.authenticate(other.client, { response: forged }));
        equal(auth.table.count(other.client), 0);
      },
    );

    await t.test(
      'A foreign account can recover without losing the pair',
      async () => {
        const p = await ready();
        const first = await login(p);
        const signal = auth.permissionSignal(
          first.client,
          ok(first.reply).sessionId,
        );
        ok(await accounts.subscribe(p.owner, p));
        await p.alice.recover('new');
        const event = p.alice.texts().at(-1);
        const request = p.request.digest;
        equal(
          await p.evidence({
            request,
            token: undefined,
            after: 3,
            events: [event],
          }),
          true,
        );
        equal(signal.aborted, true);
        equal(p.owner.events.at(-1).name, 'account/head');
        refused((await login(p)).reply);
        ok((await login(p, { label: 'new' })).reply);
        talks.reset();
        ok((await login(p, { label: 'new' })).reply);
      },
    );

    await t.test(
      'A second request cannot spend the same invitation',
      async () => {
        const p = await pair();
        const other = await kit.user('second');
        const { userId } = other;
        const request = await codec.createRequest({
          ...signer(other, away),
          peer: p.bob.userId,
          peerHome: home,
          hash: p.hash,
        });
        const { conversation } = request.body;
        equal(await p.evidence(), true);
        equal(
          await p.evidence({ userId, conversation, events: other.texts() }),
          true,
        );
        equal(accounts.foreign.has(p.alice.userId), false);
        equal(await p.evidence(), true);
        equal(accounts.foreign.has(userId), false);
        const another = { text: request.text, token: p.token };
        const [first, second] = await Promise.all([
          p.introduce(),
          talks.introduce(p.client, another),
        ]);
        equal(first, true);
        refused(second);
        equal(accounts.foreign.has(userId), false);
        equal(ok(await talks.list(p.owner, {})).total, 1);
      },
    );

    await t.test(
      'A guest cannot become the served side during introduction',
      async () => {
        const p = await pair();
        equal(await p.evidence(), true);
        const { storage } = db.globalstorage;
        const edit = storage.edit.bind(storage);
        const restore = session.patch(storage, {
          async edit(...args) {
            const lock = await edit(...args);
            await kit.login(p.alice, 'a');
            return lock;
          },
        });
        try {
          refused(await p.introduce());
          equal(talks.table.has(p.conversation), false);
          equal(talks.invitations.has(p.hash), true);
        } finally {
          restore();
        }
      },
    );

    await t.test(
      'Withdrawal inside storage stops a pending introduction',
      async () => {
        const p = await pair();
        equal(await p.evidence(), true);
        const { products } = db.globalstorage;
        const set = products.set.bind(products);
        const restore = session.patch(products, {
          async set(entity, ...args) {
            if (entity === 'conversation-evidence') {
              await kit.decide(p.bob, 'withdraw');
            }
            return set(entity, ...args);
          },
        });
        try {
          refused(await p.introduce());
          equal(talks.table.has(p.conversation), false);
        } finally {
          restore();
        }
      },
    );

    await t.test(
      'An introduction checks service and token before the signature',
      async () => {
        const p = await pair();
        equal(await p.evidence(), true);
        const calls = [];
        const { verify, invitation, isFull } = talks;
        const restore = session.patch(talks, {
          verify(...args) {
            calls.push('signature');
            return verify(...args);
          },
          invitation(...args) {
            calls.push('token');
            return invitation(...args);
          },
          isFull(...args) {
            calls.push('quota');
            return isFull(...args);
          },
        });
        try {
          refused(await p.introduce({ token: p.hash }));
          equal(calls.join(), 'token');
          calls.length = 0;
          const limit = session.patch(config.protected, { requests: 0 });
          try {
            refused(await p.introduce());
            equal(calls.join(), 'token,signature,quota');
            equal(talks.invitations.has(p.hash), true);
          } finally {
            limit();
          }
          calls.length = 0;
          await kit.decide(p.bob, 'withdraw');
          refused(await p.introduce());
          equal(calls.length, 0);
        } finally {
          restore();
        }
      },
    );

    for (const client of [...kit.clients, ...connections]) client.close();
  },
});
