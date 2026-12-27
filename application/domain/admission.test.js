({
  name: 'Admission test',
  options: {},

  async run(t) {
    const open = node.module.createRequire(`${process.cwd()}/`);
    const { createKit } = open('./test/fixtures/multi-device/chats-kit.js');
    const session = open('./test/fixtures/multi-device/session-client.js');
    const { patch, createClient } = session;
    const isRefused = (value) => value instanceof DomainError;
    const kit = await createKit({ domain, network: '10.0.20', isRefused });
    const { isCode } = kit;

    const isWaiting = (value) => {
      node.assert.ok(!isRefused(value), `${value?.code}`);
      node.assert.strictEqual(value.state, 'requested');
    };

    let count = 0;
    const ask = async (source) => {
      const user = await kit.user(`admission-${++count}`);
      const client = await kit.login(user, 'a', { accept: false });
      client.source = source;
      const reply = await domain.admission.request(client, {});
      return { user, reply };
    };

    await t.test(
      'An address asks up to its limit, then learns when',
      async () => {
        const source = '10.0.21.1';
        const restore = patch(config.admission, { perSource: 2 });
        try {
          isWaiting((await ask(source)).reply);
          isWaiting((await ask(source)).reply);
          const before = Date.now();
          const { reply } = await ask(source);
          isCode(reply, 'admission/rate');
          const opens = Date.parse(reply.cause);
          node.assert.ok(opens > before);
          node.assert.ok(opens <= before + config.admission.window);
          isWaiting((await ask('10.0.21.2')).reply);
          const asked = [
            await ask('2001:db8:21:1::1'),
            await ask('2001:db8:21:1::2'),
            await ask('2001:db8:21:2::1'),
          ];
          isCode((await ask('2001:db8:21:1::3')).reply, 'admission/rate');
          for (const { user, reply } of asked) {
            isWaiting(reply);
            await kit.decide(user, 'refuse');
          }
        } finally {
          restore();
          domain.admission.sources.clear();
        }
      },
    );

    await t.test(
      'An address holds a quarter of the waiting places',
      async () => {
        const source = '10.0.22.1';
        node.assert.ok(domain.admission.waiting() < 6);
        const restore = patch(config.admission, { waiting: 12 });
        try {
          const first = await ask(source);
          isWaiting(first.reply);
          isWaiting((await ask(source)).reply);
          isWaiting((await ask(source)).reply);
          isCode((await ask(source)).reply, 'admission/busy');
          isWaiting((await ask('10.0.22.2')).reply);
          await kit.decide(first.user, 'refuse');
          isWaiting((await ask(source)).reply);
          for (let i = 1; i <= 3; i++) {
            isWaiting((await ask(`2001:db8:22:1::${i}`)).reply);
          }
          node.assert.ok(domain.admission.waiting() < 12);
          const near = await ask('2001:db8:22:1::4');
          isCode(near.reply, 'admission/busy');
          isWaiting((await ask('2001:db8:22:2::1')).reply);
        } finally {
          restore();
          domain.admission.sources.clear();
        }
      },
    );

    await t.test('An address has its own places for visitors', async () => {
      const { admission } = domain;
      const restore = patch(config.admission, { guests: 2 });
      const clients = [];
      const visit = (source) => {
        const client = createClient(source);
        clients.push(client);
        return admission.visit(client)?.code ?? '';
      };
      const visits = (sources) => sources.map(visit);
      const crowded = 'admission/crowded';
      try {
        node.assert.deepStrictEqual(
          visits(['10.0.23.1', '10.0.23.1', '10.0.23.1', '10.0.23.2']),
          ['', '', crowded, ''],
        );
        const network = [1, 2, 3].map((n) => `2001:db8:23:1::${n}`);
        node.assert.deepStrictEqual(
          visits(network.concat('2001:db8:23:2::1')),
          ['', '', crowded, ''],
        );
        clients[4].close();
        node.assert.strictEqual(visit('2001:db8:23:1::4'), '');
        node.assert.strictEqual(admission.visitors.size, 4);
      } finally {
        restore();
        for (const client of clients) client.close();
      }
      node.assert.strictEqual(admission.visitors.size, 0);
    });
  },
});
