({
  name: 'ICE server list',
  options: {},

  async run(t) {
    const ice = config.metaice;
    const saved = {
      host: ice.host,
      port: ice.port,
      tlsPort: ice.tlsPort,
      secret: ice.secret,
      external: ice.external,
    };

    const restore = () => {
      ice.host = saved.host;
      ice.port = saved.port;
      ice.tlsPort = saved.tlsPort;
      ice.secret = saved.secret;
      ice.external = saved.external;
    };

    const baseline = () => {
      ice.host = '';
      ice.port = 3478;
      ice.tlsPort = 0;
      ice.secret = '';
      ice.external = [];
    };

    const sameUrls = (actual, expected) => {
      node.assert.strictEqual(actual.length, expected.length);
      for (let index = 0; index < expected.length; index++) {
        node.assert.strictEqual(actual[index], expected[index]);
      }
    };

    const expectStun = (entry, url) => {
      sameUrls(entry.urls, [url]);
      node.assert.strictEqual(Object.keys(entry).length, 1);
    };

    const expectTurn = (entry, peer, urls) => {
      sameUrls(entry.urls, urls);
      const separator = entry.username.indexOf(':');
      const expiryText = entry.username.slice(0, separator);
      const peerName = entry.username.slice(separator + 1);
      node.assert.strictEqual(peerName, peer);
      const expiry = Number(expiryText);
      const { secret, credentialTtl } = ice;
      const now = (expiry - credentialTtl) * 1000;
      const expected = npm.metaice.credentials({
        secret,
        peer,
        credentialTtl,
        now,
      });
      node.assert.strictEqual(entry.username, expected.username);
      node.assert.strictEqual(entry.credential, expected.credential);
      node.assert.strictEqual(Object.keys(entry).length, 3);
    };

    try {
      await t.test('tab host is used when config host is empty', async () => {
        baseline();
        const servers = domain.ice.servers('peerA', 'chat.example.com');
        node.assert.strictEqual(servers.length, 1);
        expectStun(servers[0], 'stun:chat.example.com:3478');
      });

      await t.test('IPv4 host is a STUN URL', async () => {
        baseline();
        const servers = domain.ice.servers('peerA', '127.0.0.1');
        node.assert.strictEqual(servers.length, 1);
        expectStun(servers[0], 'stun:127.0.0.1:3478');
      });

      await t.test('config host overrides the tab host', async () => {
        baseline();
        ice.host = 'stun.internal';
        const named = domain.ice.servers('peerA', 'chat.example.com');
        const ignored = domain.ice.servers('peerA', 'a b');
        node.assert.strictEqual(named.length, 1);
        node.assert.strictEqual(ignored.length, 1);
        expectStun(named[0], 'stun:stun.internal:3478');
        expectStun(ignored[0], 'stun:stun.internal:3478');
      });

      await t.test('bracketed IPv6 host is a STUN URL', async () => {
        baseline();
        const servers = domain.ice.servers('peerA', '[::1]');
        node.assert.strictEqual(servers.length, 1);
        expectStun(servers[0], 'stun:[::1]:3478');
      });

      await t.test('invalid or missing host returns external', async () => {
        baseline();
        const extra = { urls: ['stun:extra.example:3478'] };
        ice.external = [extra];
        ice.secret = 'turn-secret';
        const spaced = domain.ice.servers('peerA', 'a b');
        const missing = domain.ice.servers('peerA', undefined);
        const empty = domain.ice.servers('peerA', '');
        node.assert.strictEqual(spaced, ice.external);
        node.assert.strictEqual(missing, ice.external);
        node.assert.strictEqual(empty, ice.external);
        node.assert.strictEqual(spaced[0], extra);
      });

      await t.test('TURN only when secret and a peer are set', async () => {
        baseline();
        ice.secret = 'turn-secret';
        ice.port = 3499;
        const servers = domain.ice.servers('peerA', 'chat.example.com');
        const stun = 'stun:chat.example.com:3499';
        node.assert.strictEqual(servers.length, 2);
        expectStun(servers[0], stun);
        const udp = 'turn:chat.example.com:3499?transport=udp';
        const tcp = 'turn:chat.example.com:3499?transport=tcp';
        expectTurn(servers[1], 'peerA', [udp, tcp]);
        const absent = domain.ice.servers(undefined, 'chat.example.com');
        const blank = domain.ice.servers('', 'chat.example.com');
        node.assert.strictEqual(absent.length, 1);
        node.assert.strictEqual(blank.length, 1);
        expectStun(absent[0], stun);
        expectStun(blank[0], stun);
      });

      await t.test('no TURN without a secret', async () => {
        baseline();
        const servers = domain.ice.servers('peerA', 'chat.example.com');
        node.assert.strictEqual(servers.length, 1);
        expectStun(servers[0], 'stun:chat.example.com:3478');
      });

      await t.test('turns only when tlsPort is set', async () => {
        baseline();
        ice.secret = 'turn-secret';
        ice.tlsPort = 5349;
        const host = 'chat.example.com';
        const servers = domain.ice.servers('peerA', host);
        const udp = `turn:${host}:3478?transport=udp`;
        const tcp = `turn:${host}:3478?transport=tcp`;
        const tls = `turns:${host}:5349?transport=tcp`;
        node.assert.strictEqual(servers.length, 2);
        expectStun(servers[0], `stun:${host}:3478`);
        expectTurn(servers[1], 'peerA', [udp, tcp, tls]);
        ice.tlsPort = 0;
        const plain = domain.ice.servers('peerA', host);
        node.assert.strictEqual(plain.length, 2);
        expectTurn(plain[1], 'peerA', [udp, tcp]);
      });

      await t.test('external servers are appended unchanged', async () => {
        baseline();
        const extra = {
          urls: ['turn:extra.example:3478'],
          username: 'user',
          credential: 'pass',
        };
        ice.external = [extra];
        ice.secret = 'turn-secret';
        const servers = domain.ice.servers('peerA', 'chat.example.com');
        node.assert.strictEqual(servers.length, 3);
        node.assert.strictEqual(servers[2], extra);
      });

      await t.test('Guests of one network share a name', async () => {
        baseline();
        ice.secret = 'turn-secret';
        const guestOf = (source) => domain.ice.guestOf({ source });
        const { strictEqual, notStrictEqual, match } = node.assert;
        const name = guestOf('192.0.2.1');
        match(name, /^guest-[\w-]{43}$/);
        strictEqual(guestOf('192.0.2.1'), name);
        strictEqual(guestOf('::ffff:192.0.2.1'), name);
        notStrictEqual(guestOf('192.0.2.2'), name);
        const network = guestOf('2001:db8:0:1::1');
        strictEqual(guestOf('2001:db8:0:1:ffff::2'), network);
        notStrictEqual(guestOf('2001:db8:0:2::1'), network);
        notStrictEqual(guestOf(''), name);
        const [, turn] = domain.ice.servers(name, 'chat.example.com');
        strictEqual(turn.username.split(':')[1], name);
        ice.secret = 'another-secret';
        notStrictEqual(guestOf('192.0.2.1'), name);
      });

      const open = node.module.createRequire(`${process.cwd()}/`);
      const { createKit } = open('./test/fixtures/multi-device/chats-kit.js');
      const session = open('./test/fixtures/multi-device/session-client.js');
      const isRefused = (value) => value instanceof DomainError;
      const kit = await createKit({ domain, network: '10.0.36', isRefused });
      const { equal, deepEqual } = node.assert.strict;
      const HOST = 'chat.example.com';
      const TTL = ice.credentialTtl;
      const plain = (value) => JSON.parse(JSON.stringify(value));
      const issuedAt = ([, turn]) => {
        const [expiry] = turn.username.split(':');
        return Number(expiry) - TTL;
      };
      const secondOf = (time) => Math.floor(time / 1000);
      const peersOf = ({ args }) => args.map(({ peer }) => peer).sort();
      const stored = (peer) =>
        db.globalstorage.products.data('turn-revocation', 'local:ice', peer);
      const until = async (check) => {
        for (let i = 0; i < 500 && !check(); i++) {
          await metarhia.metautil.delay(10);
        }
        node.assert.ok(check());
      };
      const calls = [];
      let failure = null;
      let gate = null;
      const recover = session.patch(application, {
        async callProviders(request) {
          calls.push(plain(request));
          await gate;
          if (failure !== null) throw failure;
        },
      });
      const revocations = (name, run) =>
        t.test(name, async () => {
          baseline();
          ice.secret = 'turn-secret';
          domain.ice.revoked.clear();
          failure = null;
          calls.length = 0;
          await run();
          domain.ice.end();
          for (const peer of domain.ice.revoked.keys()) {
            const { products } = db.globalstorage;
            await products.drop('turn-revocation', 'local:ice', peer);
          }
        });

      try {
        await revocations('A removed device loses its credential', async () => {
          const user = await kit.user('ice-removed');
          const gone = await user.add('b');
          const away = await user.add('c');
          const owner = await kit.login(user, 'a');
          const client = await kit.login(user, 'b');
          const { deviceId: peer } = gone;
          domain.presence.announce(client, { peer, nick: 'b' });
          const before = await domain.ice.serversFor(client, HOST);
          equal(before[1].username.split(':')[1], peer);
          const { userId } = user;
          const events = [await user.remove('b'), await user.remove('c')];
          const reply = await domain.accounts.append(owner, { userId, events });
          equal(isRefused(reply), false);
          await until(() => calls.length > 0);
          const [{ name, method, args }] = calls;
          equal(`${name}/${method}`, 'metaice/revoke');
          deepEqual(peersOf({ args }), [peer, away.deviceId].sort());
          for (const { time } of args) {
            node.assert.ok(secondOf(time) >= issuedAt(before));
          }
          equal((await stored(peer)).time, domain.ice.revoked.get(peer));
          const after = await domain.ice.serversFor(client, HOST);
          equal(after.length, 1);
          const kept = await domain.ice.deviceOf(owner);
          equal(kept, user.devices.a.deviceId);
          equal(calls.length, 1);
        });

        await revocations('A crash in between leaves an entry', async () => {
          const user = await kit.user('ice-crash');
          const { deviceId } = await user.add('b');
          const owner = await kit.login(user, 'a');
          const { storage } = db.globalstorage;
          const heal = session.patch(storage, {
            entryLog: () => {
              throw new Error('Crash before the event');
            },
          });
          const { userId } = user;
          const events = [await user.remove('b')];
          const reply = await domain.accounts
            .append(owner, { userId, events })
            .finally(heal);
          equal(isRefused(reply), true);
          equal(calls.length, 0);
          node.assert.ok((await stored(deviceId)).time > 0);
        });

        await revocations('A withdrawn account loses them all', async () => {
          const user = await kit.user('ice-withdrawn');
          await user.add('b', 'storage');
          await kit.login(user, 'a');
          await kit.decide(user, 'withdraw');
          await domain.ice.tail;
          const ids = Object.values(user.devices).map((one) => one.deviceId);
          deepEqual(peersOf(calls.at(-1)), ids.sort());
          const [peer] = ids;
          const time = domain.ice.revoked.get(peer);
          await kit.decide(user, 'accept');
          await domain.ice.tail;
          equal(calls.length, 1);
          const again = domain.ice.servers(peer, HOST);
          node.assert.ok(issuedAt(again) > secondOf(time));
          await domain.ice.revoke([peer]);
          const next = domain.ice.revoked.get(peer);
          node.assert.ok(secondOf(next) >= issuedAt(again));
        });

        await revocations('A device served elsewhere keeps it', async () => {
          const user = await kit.user('ice-shared');
          const shared = await user.add('b');
          const gone = await user.add('c');
          const owner = await kit.login(user, 'a');
          const other = await kit.login(await kit.user('ice-other'), 'a');
          const state = domain.auth.stateOf(other);
          const { deviceId } = shared;
          domain.auth.attach(other, state, { ...state.principal, deviceId });
          const { userId } = user;
          const events = [await user.remove('b'), await user.remove('c')];
          const reply = await domain.accounts.append(owner, { userId, events });
          equal(isRefused(reply), false);
          await until(() => calls.length > 0);
          await domain.ice.tail;
          deepEqual(peersOf(calls.at(-1)), [gone.deviceId]);
          const main = user.devices.a.deviceId;
          const second = { ...state.principal, deviceId: main };
          domain.auth.attach(other, state, second);
          await kit.decide(user, 'withdraw');
          await domain.ice.tail;
          equal(domain.ice.revoked.has(main), false);
          await kit.decide(user, 'accept');
          other.close();
          await kit.decide(user, 'withdraw');
          await domain.ice.tail;
          deepEqual(peersOf(calls.at(-1)), [gone.deviceId, main].sort());
        });

        await revocations('A failed list is sent again', async () => {
          const wait = session.patch(domain.ice, { retry: 20 });
          const errors = [];
          const quiet = session.patch(console, {
            error: (error) => errors.push(error),
          });
          try {
            const code = 'EPROVIDER';
            failure = Object.assign(new Error('refused'), { code });
            await domain.ice.revoke(['a'.repeat(64)]);
            await domain.ice.tail;
            deepEqual(errors, [failure]);
            failure = null;
            await until(() => calls.length > 1);
            deepEqual(calls[1], calls[0]);
            await domain.ice.revoke(['b'.repeat(64)]);
            await domain.ice.tail;
            deepEqual(calls[2].args[0], calls[0].args[0]);
            equal(calls[2].args.length, 2);
            equal(errors.length, 1);
          } finally {
            quiet();
            wait();
          }
        });

        await revocations('Marks in a row share one list', async () => {
          const names = Array.from({ length: 50 }, (_, i) => `guest-${i}`);
          const [first, ...others] = names;
          const { promise, resolve } = Promise.withResolvers();
          gate = promise;
          try {
            await domain.ice.revoke([first]);
            await until(() => calls.length === 1);
            for (const name of others) await domain.ice.revoke([name]);
            equal(calls.length, 1);
          } finally {
            gate = null;
            resolve();
          }
          await domain.ice.tail;
          equal(calls.length, 2);
          deepEqual(peersOf(calls[0]), [first]);
          deepEqual(peersOf(calls[1]), names.toSorted());
          await domain.ice.revoke([first]);
          await domain.ice.tail;
          equal(calls.length, 3);
        });

        await revocations('A start repeats what is still valid', async () => {
          const { products } = db.globalstorage;
          const now = Date.now();
          const live = { peer: 'c'.repeat(64), time: now - TTL * 1000 + 60000 };
          const over = { peer: 'd'.repeat(64), time: now - TTL * 1000 };
          for (const { peer, time } of [live, over]) {
            const data = { time };
            const options = { sync: 'local' };
            const scope = 'local:ice';
            await products.set('turn-revocation', scope, peer, data, options);
          }
          domain.ice.loading = null;
          await domain.ice.begin();
          await domain.ice.tail;
          deepEqual(calls.at(-1).args, [live]);
          equal(await stored(over.peer), null);
          equal((await stored(live.peer)).time, live.time);
        });

        await revocations('A mark is made before the list loads', async () => {
          const { products } = db.globalstorage;
          const [peer, later] = ['f', '9'].map((digit) => digit.repeat(64));
          const now = Date.now();
          const times = [
            [peer, now - 60000],
            [later, now + 60000],
          ];
          for (const [id, time] of times) {
            const options = { sync: 'local' };
            const scope = 'local:ice';
            await products.set('turn-revocation', scope, id, { time }, options);
          }
          domain.ice.loading = null;
          const ending = domain.ice.revoke([peer, later]);
          const time = domain.ice.revoked.get(peer);
          node.assert.ok(time >= now);
          const next = domain.ice.servers(peer, HOST);
          node.assert.ok(issuedAt(next) > secondOf(time));
          await ending;
          await domain.ice.tail;
          equal(domain.ice.revoked.get(peer), time);
          equal((await stored(peer)).time, time);
          equal(domain.ice.revoked.get(later), now + 60000);
        });

        await revocations('Nothing is kept without a secret', async () => {
          ice.secret = '';
          await domain.ice.revoke(['e'.repeat(64)]);
          await domain.ice.tail;
          equal(domain.ice.revoked.size, 0);
          equal(calls.length, 0);
        });
      } finally {
        recover();
        for (const client of kit.clients) client.close();
      }
    } finally {
      restore();
    }
  },
});
