({
  name: 'Video test',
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

    const ROOM = 'a'.repeat(64);
    const ADA = '00000000-0000-4000-8000-00000000000a';
    const BOB = '00000000-0000-4000-8000-00000000000b';
    const MAL = '00000000-0000-4000-8000-00000000000c';

    const principalOf = (deviceId) => ({
      userId: 'u'.repeat(64),
      deviceId,
      perms: ['send-message'],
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

    const login = (client, deviceId) => {
      const state = domain.auth.stateOf(client);
      domain.auth.attach(client, state, principalOf(deviceId));
    };

    const offer = (from, to) => ({
      protocol: 'metacom:rtc',
      version: 1,
      source: from,
      target: to,
      generation: ADA,
      description: { type: 'offer', sdp: 'v=0' },
    });

    const reset = () => {
      domain.video.rooms.clear();
    };

    await t.test('Swarm peers belong to their connection', async () => {
      const ada = createClient();
      const bob = createClient();
      const mallory = createClient();
      login(ada, 'a'.repeat(64));
      const joined = domain.video.announce(ada, { room: ROOM, peer: ADA });
      node.assert.deepStrictEqual(joined.peers, [ADA]);
      domain.video.announce(bob, { room: ROOM, peer: BOB });
      node.assert.strictEqual(
        domain.video.announce(mallory, { room: ROOM, peer: ADA }),
        null,
      );
      const hijack = {
        room: ROOM,
        from: ADA,
        to: BOB,
        message: offer(ADA, BOB),
      };
      node.assert.strictEqual(domain.video.signal(mallory, hijack), false);
      node.assert.strictEqual(
        domain.video.leave(mallory, { room: ROOM, peer: ADA }),
        false,
      );
      node.assert.strictEqual(domain.video.signal(ada, hijack), true);
      const relayed = bob.events.filter((e) => e.name === 'video/signal');
      node.assert.strictEqual(relayed.length, 1);
      node.assert.strictEqual(relayed[0].data.message.source, ADA);
      const forged = { ...hijack, message: offer(BOB, ADA) };
      node.assert.strictEqual(domain.video.signal(ada, forged), false);
      ada.close();
      bob.close();
      mallory.close();
      reset();
    });

    await t.test('Swarm events carry no account details', async () => {
      const ada = createClient();
      const bob = createClient();
      login(ada, 'd'.repeat(64));
      domain.video.announce(ada, { room: ROOM, peer: ADA });
      domain.video.announce(bob, { room: ROOM, peer: BOB });
      domain.video.signal(ada, {
        room: ROOM,
        from: ADA,
        to: BOB,
        message: offer(ADA, BOB),
      });
      const text = JSON.stringify([...ada.events, ...bob.events]);
      for (const secret of ['perms', 'userId', 'deviceId', 'sessionId']) {
        node.assert.strictEqual(text.includes(secret), false);
        node.assert.strictEqual(text.includes('d'.repeat(64)), false);
      }
      node.assert.strictEqual(
        domain.video.signal(bob, {
          room: ROOM,
          from: BOB,
          to: MAL,
          message: offer(BOB, MAL),
        }),
        false,
      );
      ada.close();
      bob.close();
      reset();
    });
  },
});
