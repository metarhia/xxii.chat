({
  name: 'Admission test',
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
    const kit = await createKit({ domain, network: '10.0.20', isRefused });

    const isCode = (value, code) => {
      node.assert.ok(isRefused(value), `${code} expected`);
      node.assert.strictEqual(value.code, code);
    };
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
        } finally {
          restore();
          domain.admission.sources.clear();
        }
      },
    );
  },
});
