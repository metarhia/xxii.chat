'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Server } = require('metacom');
const {
  open,
  sign,
  importKey,
  Permissions,
  registerStorage,
} = require('globalstorage');

process.once('message', async ({ path, secret, privateKey, mode }) => {
  const options = { audit: mode === 'audit' };
  let storage = await open({ path, ...options });
  const signingKey = await importKey(privateKey, 'sign', 'private');
  const rights = [
    { read: true, write: true, delete: true, scope: 'room' },
    { entity: 'anchor', scope: 'audit', read: true },
  ];
  const permissions = new Permissions();
  const silent = () => {};
  const console = {
    log: silent,
    debug: silent,
    warn: silent,
    info: silent,
    error: silent,
  };
  const server = new Server(
    { console },
    {
      host: '127.0.0.1',
      port: 0,
      protocol: 'http',
      timeouts: { bind: 100 },
      generateId: randomUUID,
    },
  );
  await server.listen();
  server.register('session', {
    async open({ challenge, proof }, { client }) {
      assert.equal(proof, secret);
      const { replica } = storage;
      const token = permissions.grant(rights, { client });
      const signature = await sign(signingKey, 'test:recovery:node', [
        challenge,
        replica,
        token,
      ]);
      return { token, signature, replica };
    },
  });
  const methods = {
    release: 'public',
    boundary: 'public',
    exportPage: 'public',
    importPage: 'public',
  };
  let service = registerStorage(server, storage, { permissions, methods });
  process.on('message', async (command) => {
    service.close();
    if (command.path) {
      await storage.close();
      storage = await open({ path: command.path, ...options });
      service = registerStorage(server, storage, { permissions, methods });
      process.send('ready');
      return;
    }
    await server.close();
    await storage.close();
    process.disconnect();
  });
  process.send({ port: server.httpServer.address().port });
});
