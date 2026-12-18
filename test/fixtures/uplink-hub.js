'use strict';

const { randomUUID } = require('node:crypto');
const { Metacom, Server } = require('metacom');
const { open, Permissions, registerStorage } = require('globalstorage');
const { defer } = require('../harness.js');

const noop = () => {};
const logger = { log: noop, info: noop, warn: noop, error: noop, debug: noop };
const WRITE = [{ read: true, write: true, delete: true }];
const ROUTES = [
  'boundary',
  'confirmed',
  'exportPage',
  'revisionNodes',
  'importPage',
  'editing',
];

const createHub = async (t, options = {}) => {
  const { schema, rules = WRITE, routes = ROUTES, ...limits } = options;
  const storage = await open({ memory: true, schema, ...limits });
  defer(t, () => storage.close());
  const permissions = new Permissions();
  const server = new Server(
    { console: logger },
    {
      host: '127.0.0.1',
      port: 0,
      protocol: 'http',
      timeouts: { bind: 100 },
      generateId: randomUUID,
    },
  );
  await server.listen();
  defer(t, () => server.close());
  const grants = new Map();
  server.register('hubSession', {
    open({ replica, selection = rules }, { client }) {
      const options = { client };
      if (replica !== undefined) options.replica = replica;
      const token = permissions.grant(selection, options);
      grants.set(token, client);
      return { token };
    },
  });
  const methods = Object.fromEntries(routes.map((name) => [name, 'public']));
  const service = registerStorage(server, storage, { permissions, methods });
  defer(t, () => service.close());
  const address = `ws://127.0.0.1:${server.httpServer.address().port}/`;
  const attach = async (local, replica, selection = rules) => {
    const connection = await Metacom.connect(address);
    defer(t, () => connection.close());
    await connection.load('hubSession', 'globalstorage');
    const grant = await connection.api.hubSession.open({ replica, selection });
    const access = Permissions.local(selection);
    const attached = { ...grant, mode: 'manual', access, peer: 'hub' };
    await local.sync.attach(connection, attached);
    return connection;
  };
  return { storage, permissions, server, attach };
};

module.exports = { createHub };
