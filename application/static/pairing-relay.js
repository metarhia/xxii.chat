import { createRelayUnit } from './relay-unit.js';

const EVENTS = ['joined', 'message', 'closed'];

const createServerRelay = (connection, open = null) => {
  const handlers = new Map();

  const unit = createRelayUnit('pairing', 'pairing/offline', (api, server) => {
    for (const name of EVENTS) {
      api.on(name, (data) => {
        if (connection() === server) handlers.get(name)?.(data);
      });
    }
    return api;
  });

  const ready = async () => {
    const current = connection();
    if (current?.active || !open) return current;
    await open();
    return connection();
  };

  const call = (name) => async (args) => {
    const server = await ready();
    const api = await unit(server);
    return api[name](args);
  };

  return {
    on: (name, handler) => handlers.set(name, handler),
    create: call('create'),
    join: call('join'),
    exchange: call('exchange'),
    confirm: call('confirm'),
    cancel: call('cancel'),
  };
};

export { createServerRelay };
