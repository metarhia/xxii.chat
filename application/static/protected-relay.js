import { coded } from './canonical.js';
import { checkRelay, createRelayUnit } from './relay-unit.js';

const createProtectedRelay = (connection) => {
  const handlers = { conversation: new Set() };
  const listen = (name) => (handler) => {
    const listeners = handlers[name];
    listeners.add(handler);
    return () => listeners.delete(handler);
  };

  const load = createRelayUnit('protected', 'sync/offline', (api, server) => {
    for (const [name, listeners] of Object.entries(handlers)) {
      api.on(name, (data) => {
        if (connection() !== server) return;
        for (const handler of [...listeners]) handler(data);
      });
    }
    return api;
  });

  const call = (name) => async (args) => {
    const server = connection();
    if (!server?.active) throw coded('sync/offline');
    const api = await load(server);
    checkRelay(connection, server);
    const result = await api[name](args);
    checkRelay(connection, server);
    return result;
  };

  const close = () => {
    for (const listeners of Object.values(handlers)) listeners.clear();
  };

  return {
    close,
    available: () => connection()?.active === true,
    onConversation: listen('conversation'),
    request: call('request'),
    accept: call('accept'),
    admit: call('admit'),
    drop: call('drop'),
    conversations: call('conversations'),
  };
};

export { createProtectedRelay };
