import { createRelayUnit } from './relay-unit.js';

const EVENTS = ['joined', 'message', 'closed'];

const createServerRelay = (connection) => {
  const handlers = new Map();

  const unit = createRelayUnit('pairing', 'pairing/offline', (api, server) => {
    for (const name of EVENTS) {
      api.on(name, (data) => {
        if (connection() === server) handlers.get(name)?.(data);
      });
    }
    return api;
  });

  const call = (name) => async (args) => (await unit(connection()))[name](args);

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
