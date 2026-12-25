({
  name: 'Storage service test',
  options: {},

  async run(t) {
    const EXPOSED = [
      'finish',
      'manifest',
      'prepare',
      'readRanges',
      'writeRanges',
    ];
    const { host, port } = application.server;
    const url = `http://${host || '127.0.0.1'}:${port}/api`;
    let id = 0;
    const call = async (method, args = {}) => {
      const packet = { type: 'call', id: `${++id}`, method, args };
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(packet),
      });
      return response.json();
    };

    await t.test(
      'The owner worker exposes only the listed routes',
      async () => {
        node.assert.strictEqual(application.worker.owner, true);
        node.assert.ok(db.globalstorage.service);
        const { globalstorage } = await application.introspect([
          'globalstorage',
        ]);
        node.assert.deepStrictEqual(Object.keys(globalstorage).sort(), EXPOSED);
      },
    );

    await t.test('Unlisted routes are not found', async () => {
      for (const name of [
        'revisionNodes',
        'invokeContract',
        'contractEvidence',
        'readRange',
        'writeRange',
      ]) {
        const reply = await call(`globalstorage/${name}`);
        node.assert.strictEqual(reply.error?.code, 404, name);
      }
    });

    await t.test('Range streams have a finite call timeout', async () => {
      const SLOW_LINK = 128 * 1024;
      const largest = config.blobs.bytes;
      const needed = (largest / SLOW_LINK) * 1000;
      const { methods } = config.services.units.globalstorage;
      for (const name of ['readRanges', 'writeRanges']) {
        const { timeout } = methods[name];
        node.assert.ok(Number.isSafeInteger(timeout), name);
        node.assert.ok(timeout >= needed, name);
      }
    });

    await t.test('One address cannot hold every range slot', async () => {
      const { methods } = config.services.units.globalstorage;
      const limit = methods.writeRanges.client;
      const { open } = npm.globalstorage;
      const { permissions } = db.globalstorage;
      const local = await open({ memory: true });
      const origin = `http://${host || '127.0.0.1'}:${port}`;
      const { Metacom } = metarhia.metacom;
      const fixture = (file) => {
        const path = node.path.join(process.cwd(), 'test/fixtures', file);
        return node.module.createRequire(path)(path);
      };
      const { createKit } = fixture('multi-device/chats-kit.js');
      const { connectAs } = fixture('multi-device/node-client.js');
      const isRefused = (value) => value instanceof DomainError;
      const kit = await createKit({ domain, network: '10.0.31', isRefused });
      const account = await kit.user('slots');
      await kit.login(account, 'a');
      const clients = await Promise.all([
        Metacom.connect(origin.replace('http', 'ws')),
        connectAs(origin, account),
      ]);
      const upload = async (text) => {
        const bytes = new TextEncoder().encode(text);
        const draft = await local.binary.open({
          namespace: 'local',
          size: bytes.length,
        });
        try {
          await draft.write(bytes, 0);
          const sealed = await draft.seal();
          const reader = await local.binary.openSealed(sealed);
          const { manifest } = reader;
          await reader.close();
          const namespace = 'client-limit';
          const reference = { ...sealed, namespace };
          const rules = [{ namespace, write: true }];
          return { bytes, manifest, reference, rules };
        } finally {
          await draft.close();
        }
      };
      const held = [];
      try {
        const [first, second] = clients;
        await Promise.all(
          clients.map((client) => client.load('globalstorage')),
        );
        const stalled = await upload('stalled upload');
        const own = { requireUpload: true };
        const token = permissions.grant(stalled.rules, own);
        const { reference, manifest } = stalled;
        const args = { token, reference };
        const api = first.api.globalstorage;
        const ranges = await api.prepare({ ...args, manifest });
        const write = () => {
          const stream = first.createStream('stall', reference.size);
          const call = api.writeRanges({
            ...args,
            ranges,
            streamId: stream.id,
          });
          const settled = call.then(
            () => null,
            (error) => error,
          );
          held.push(settled);
          return settled;
        };
        for (let i = 0; i < limit; i++) write();
        await new Promise((resolve) => {
          setTimeout(resolve, 200);
        });
        const refused = await write();
        node.assert.strictEqual(refused?.code, 429);
        const served = await upload('served upload');
        const other = permissions.grant(served.rules, own);
        const peer = second.api.globalstorage;
        const target = { token: other, reference: served.reference };
        const parts = await peer.prepare({
          ...target,
          manifest: served.manifest,
        });
        const stream = second.createStream('served', served.bytes.length);
        const written = peer.writeRanges({
          ...target,
          ranges: parts,
          streamId: stream.id,
        });
        await stream.write(served.bytes);
        await stream.end();
        node.assert.strictEqual(await written, undefined);
      } finally {
        for (const client of clients) client.close();
        await Promise.all(held);
        await local.close();
      }
    });

    await t.test('Listed routes still require a grant', async () => {
      for (const method of EXPOSED) {
        const args = { token: 'unknown' };
        const reply = await call(`globalstorage/${method}`, args);
        node.assert.strictEqual(reply.error?.code, 403, method);
      }
    });
  },
});
