({
  name: 'Known signalling test',
  options: {},

  async run(t) {
    const root = process.cwd();
    const open = (file) => {
      const path = node.path.join(root, file);
      return node.module.createRequire(path)(path);
    };
    const { identityEnvironment } = open('test/fixtures/storage.js');
    const { Metacom } = open('application/static/metacom.js');
    const known = open('application/static/known-signaling.js');
    const trust = open('application/static/node-trust.js');
    const upstream = open('application/static/upstream-auth.js');
    const service = open('application/static/identity.js');

    const { host, port } = application.server;
    const endpoint = `http://${host || '127.0.0.1'}:${port}/`;
    const origin = known.originOf(endpoint);
    const REMOTE = 'c'.repeat(64);

    const env = await identityEnvironment();
    const { storage } = env;
    const identity = service.createIdentityService({ createEnv: () => env });
    const local = await identity.api.identity();

    const created = [];
    const create = Metacom.create;
    Metacom.create = (url, options) => {
      const client = create.call(Metacom, url, options);
      created.push(client);
      return client;
    };

    const reports = [];
    const units = {};
    const signaling = known.createKnownSignaling({
      proxy: {
        register: (name, api) => Object.assign(units, api),
        broadcast() {},
      },
      identity,
      storage,
      authorize: async () => local.userId,
      prepare: async () => true,
      node: () => 'https://home.example',
      report: (error) => reports.push(error),
    });

    const signIn = async () => {
      const opened = await units.open({ endpoint, device: REMOTE });
      node.assert.deepStrictEqual(
        JSON.stringify(opened),
        JSON.stringify({ userId: local.userId, deviceId: REMOTE }),
      );
      const client = created.at(-1);
      const settings = { ...client.protection.endpoint };
      units.close({ device: REMOTE });
      return settings;
    };

    const pin = async () => {
      const protection = { session: 'required', verify: async () => true };
      const url = origin.replace(/^http/, 'ws');
      const client = Metacom.create(url, { protection });
      try {
        await client.open();
        const verifyNode = (metacom, at, principal, signal) =>
          trust.verifyNodeIdentity({
            storage,
            identity,
            client: metacom,
            endpoint: at,
            principal,
            signal,
            onReview() {},
          });
        const auth = upstream.createUpstreamAuth({
          identity,
          origin,
          verifyNode,
        });
        const state = await auth.restore(client);
        node.assert.strictEqual(state.state, 'authenticated', state.code);
      } finally {
        client.close();
      }
    };

    try {
      await t.test(
        'An unpinned known node signs in over a session',
        async () => {
          node.assert.strictEqual(
            await trust.hasPin(storage, origin, local.userId),
            false,
          );
          const endpointState = await signIn();
          node.assert.strictEqual(endpointState.state, 'established');
          node.assert.strictEqual(endpointState.peer.verified, true);
        },
      );

      await t.test('A pinned known node signs in over a session', async () => {
        await pin();
        node.assert.strictEqual(
          await trust.hasPin(storage, origin, local.userId),
          true,
        );
        const endpointState = await signIn();
        node.assert.strictEqual(endpointState.state, 'established');
        node.assert.strictEqual(endpointState.peer.verified, true);
      });
    } finally {
      signaling.stop();
      Metacom.create = create;
      for (const client of created) client.close();
      await storage.close();
      await metarhia.metautil.delay(50);
    }
    node.assert.strictEqual(reports.length, 0, `${reports[0]?.stack}`);
  },
});
