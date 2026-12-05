({
  name: 'Presence test',
  options: {},

  async run(t) {
    const createClient = () => {
      const events = [];
      const listeners = [];
      const on = (name, listener) => listeners.push(listener);
      const emit = (name, data) => events.push({ name, data });
      const close = () => {
        for (const listener of listeners) listener();
      };
      return { events, on, emit, close };
    };

    const rtc = (source, target) => ({
      protocol: 'metacom:rtc',
      source,
      target,
    });

    const device = (letter) => letter.repeat(64);
    const principalOf = (deviceId, perms = ['send-message', 'relay']) => ({
      userId: 'u'.repeat(64),
      deviceId,
      perms,
      head: 'h'.repeat(64),
      currentHead: 'h'.repeat(64),
      gen: 0,
      seq: 0,
      stale: false,
      conflict: null,
      role: 'client',
      sessionId: 'session',
      name: 'Device',
      kind: 'desktop',
      admin: true,
    });

    const login = (client, principal) => {
      const state = domain.auth.stateOf(client);
      return domain.auth.attach(client, state, principal);
    };

    await t.test('Peers announce and see each other', async () => {
      const ada = createClient();
      const bob = createClient();
      login(ada, principalOf('p-ada'));
      login(bob, principalOf('p-bob'));
      domain.presence.announce(ada, { peer: 'p-ada', nick: 'ada' });
      const list = domain.presence.announce(bob, {
        peer: 'p-bob',
        nick: 'bob',
      });
      const peers = list.map(({ peer, status }) => `${peer}:${status}`);
      node.assert.ok(peers.includes('p-ada:online'));
      node.assert.ok(peers.includes('p-bob:online'));
      const update = ada.events.at(-1);
      node.assert.strictEqual(update.name, 'presence/update');
      bob.close();
      const entry = domain.presence.peers.get('p-bob');
      node.assert.strictEqual(entry.status, 'offline');
      ada.close();
    });

    await t.test('Signaling goes only to the target peer', async () => {
      const ada = createClient();
      const bob = createClient();
      login(ada, principalOf('p-ada'));
      login(bob, principalOf('p-bob'));
      domain.presence.announce(ada, { peer: 'p-ada', nick: 'ada' });
      domain.presence.announce(bob, { peer: 'p-bob', nick: 'bob' });
      ada.events.length = 0;
      bob.events.length = 0;
      const message = rtc('p-ada', 'p-bob');
      node.assert.strictEqual(domain.presence.signal(ada, message), true);
      node.assert.deepStrictEqual(bob.events, [
        { name: 'signal/message', data: message },
      ]);
      node.assert.deepStrictEqual(ada.events, []);
      const spoofed = rtc('p-bob', 'p-ada');
      node.assert.strictEqual(domain.presence.signal(ada, spoofed), false);
      const missing = rtc('p-ada', 'p-none');
      node.assert.strictEqual(domain.presence.signal(ada, missing), false);
      ada.close();
      bob.close();
    });

    await t.test(
      'Anonymous announces cannot claim authenticated ids',
      async () => {
        const ada = createClient();
        const mallory = createClient();
        const id = device('a');
        login(ada, principalOf(id));
        node.assert.ok(
          Array.isArray(
            domain.presence.announce(ada, { peer: id, nick: 'ada' }),
          ),
        );
        node.assert.strictEqual(
          domain.presence.announce(mallory, { peer: id, nick: 'evil' }),
          false,
        );
        node.assert.strictEqual(domain.presence.clients.get(id), ada);
        node.assert.strictEqual(
          domain.presence.announce(mallory, {
            peer: device('b'),
            nick: 'evil',
          }),
          false,
        );
        node.assert.strictEqual(
          domain.presence.announce(mallory, { peer: 'p-legacy', nick: 'm' }),
          false,
        );
        ada.close();
        mallory.close();
        node.assert.strictEqual(domain.auth.states.has(mallory), false);
      },
    );

    await t.test(
      'An authenticated connection announces only its own id',
      async () => {
        const ada = createClient();
        const bob = createClient();
        login(ada, principalOf(device('a')));
        login(bob, principalOf(device('b')));
        node.assert.strictEqual(
          domain.presence.announce(ada, { peer: device('b'), nick: 'spoof' }),
          false,
        );
        node.assert.strictEqual(domain.presence.peerOf(ada), '');
        node.assert.ok(
          Array.isArray(
            domain.presence.announce(ada, { peer: device('a'), nick: 'ada' }),
          ),
        );
        node.assert.ok(
          Array.isArray(
            domain.presence.announce(bob, { peer: device('b'), nick: 'bob' }),
          ),
        );
        node.assert.strictEqual(domain.presence.peerOf(ada), device('a'));
        const message = rtc(device('a'), device('b'));
        node.assert.strictEqual(domain.presence.signal(ada, message), true);
        node.assert.strictEqual(
          domain.presence.signal(bob, rtc(device('a'), device('b'))),
          false,
        );
        ada.close();
        bob.close();
      },
    );

    await t.test('Devices without chat permissions do not appear', async () => {
      const relay = createClient();
      login(relay, principalOf(device('d'), ['relay']));
      node.assert.strictEqual(
        domain.presence.announce(relay, { peer: device('d'), nick: 'relay' }),
        false,
      );
      node.assert.strictEqual(
        domain.presence.announce(relay, { peer: 'p-legacy', nick: 'relay' }),
        false,
      );
      relay.close();
    });

    await t.test(
      'Signaling stops when the device loses its binding',
      async () => {
        const ada = createClient();
        const bob = createClient();
        login(ada, principalOf(device('a')));
        login(bob, principalOf(device('b')));
        domain.presence.announce(ada, { peer: device('a'), nick: 'ada' });
        domain.presence.announce(bob, { peer: device('b'), nick: 'bob' });
        const message = rtc(device('a'), device('b'));
        node.assert.strictEqual(domain.presence.signal(ada, message), true);
        domain.auth.close(ada, 'revoked');
        node.assert.strictEqual(domain.presence.signal(ada, message), false);
        const forged = createClient();
        node.assert.strictEqual(
          domain.presence.signal(forged, rtc(device('a'), device('b'))),
          false,
        );
        const legacy = createClient();
        domain.presence.announce(legacy, { peer: 'p-open', nick: 'old' });
        node.assert.strictEqual(
          domain.presence.signal(legacy, rtc('p-open', device('b'))),
          false,
        );
        node.assert.strictEqual(
          domain.presence.signal(legacy, rtc(device('b'), device('b'))),
          false,
        );
        for (const client of [ada, bob, forged, legacy]) client.close();
      },
    );

    await t.test(
      'Public presence carries no private device details',
      async () => {
        const ada = createClient();
        login(ada, principalOf(device('a')));
        const list = domain.presence.announce(ada, {
          peer: device('a'),
          nick: 'ada',
        });
        const entry = list.find((item) => item.peer === device('a'));
        node.assert.deepStrictEqual(Object.keys(entry).sort(), [
          'nick',
          'peer',
          'seen',
          'status',
          'userId',
        ]);
        const text = JSON.stringify(domain.presence.list());
        for (const secret of ['perms', 'deviceId', 'session']) {
          node.assert.strictEqual(text.includes(secret), false);
        }
        ada.close();
      },
    );
  },
});
