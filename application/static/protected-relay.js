import { coded } from './canonical.js';
import { checkRelay, createRelayUnit } from './relay-unit.js';

const STORAGE = new Set(['push', 'pull', 'prune', 'subscribe']);

const createProtectedRelay = (connection) => {
  const handlers = {
    head: new Set(),
    membership: new Set(),
    conversation: new Set(),
  };
  const listen = (name) => (handler) => {
    const listeners = handlers[name];
    listeners.add(handler);
    return () => listeners.delete(handler);
  };

  const load = createRelayUnit('protected', 'sync/offline', (api, server) => {
    let storage = null;
    server.on('close', () => {
      storage = null;
    });
    for (const [name, listeners] of Object.entries(handlers)) {
      api.on(name, (data) => {
        if (connection() !== server) return;
        for (const handler of [...listeners]) handler(data);
      });
    }
    const storageEnabled = async () => {
      checkRelay(connection, server);
      if (!api.status) return true;
      storage ??= api.status();
      const pending = storage;
      const { persist } = await pending.catch((error) => {
        if (storage === pending) storage = null;
        throw error;
      });
      checkRelay(connection, server);
      return persist;
    };
    return { api, storageEnabled };
  });

  const unit = (server) => {
    if (!server?.active) throw coded('sync/offline');
    return load(server);
  };

  const call = (name) => async (args) => {
    const server = connection();
    const { api, storageEnabled } = await unit(server);
    checkRelay(connection, server);
    if (STORAGE.has(name)) {
      const enabled = await storageEnabled();
      if (!enabled) throw coded('protected/storage-disabled');
    }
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
    endpoint: () => connection()?.url ?? '',
    storageEnabled: async () => (await unit(connection())).storageEnabled(),
    onHead: listen('head'),
    onMembership: listen('membership'),
    onConversation: listen('conversation'),
    request: call('request'),
    accept: call('accept'),
    drop: call('drop'),
    conversations: call('conversations'),
    history: call('history'),
    announce: call('announce'),
    watch: call('members'),
    push: call('push'),
    pull: call('pull'),
    prune: call('prune'),
    subscribe: call('subscribe'),
  };
};

export { createProtectedRelay };
