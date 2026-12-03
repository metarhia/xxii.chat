const failure = (code) => {
  const error = new Error(code);
  error.code = code;
  return error;
};

const unavailable = () => failure('sync/offline');
const STORAGE = new Set(['push', 'pull', 'prune', 'subscribe']);

const createProtectedRelay = (connection) => {
  const handlers = new Set();
  const watchers = new Set();
  const talkers = new Set();
  let loading = null;
  let current = null;
  let storage = null;

  const load = async (server) => {
    await server.load('protected');
    server.on('close', () => {
      if (current === server) storage = null;
    });
    const api = server.api.protected;
    api.on('head', (data) => {
      if (connection() !== server) return;
      for (const handler of [...handlers]) handler(data);
    });
    api.on('membership', (data) => {
      if (connection() !== server) return;
      for (const handler of [...watchers]) handler(data);
    });
    api.on('conversation', (data) => {
      if (connection() !== server) return;
      for (const handler of [...talkers]) handler(data);
    });
    return api;
  };

  const unit = (server) => {
    if (!server?.active) throw unavailable();
    if (server !== current) {
      loading = null;
      storage = null;
      current = server;
    }
    loading ??= load(server).catch((error) => {
      if (current === server) loading = null;
      throw error;
    });
    return loading;
  };

  const storageEnabled = async (server, api) => {
    if (connection() !== server || !server.active) throw unavailable();
    if (!api.status) return true;
    storage ??= api.status().catch((error) => {
      if (current === server) storage = null;
      throw error;
    });
    const { persist } = await storage;
    if (connection() !== server || !server.active) throw unavailable();
    return persist;
  };

  const call = (name) => async (args) => {
    const server = connection();
    const api = await unit(server);
    if (connection() !== server || !server.active) throw unavailable();
    if (STORAGE.has(name)) {
      const enabled = await storageEnabled(server, api);
      if (!enabled) throw failure('protected/storage-disabled');
    }
    const result = await api[name](args);
    if (connection() !== server || !server.active) throw unavailable();
    return result;
  };

  return {
    available: () => connection()?.active === true,
    endpoint: () => connection()?.url ?? '',
    storageEnabled: async () => {
      const server = connection();
      return storageEnabled(server, await unit(server));
    },
    onHead: (handler) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    onMembership: (handler) => {
      watchers.add(handler);
      return () => watchers.delete(handler);
    },
    onConversation: (handler) => {
      talkers.add(handler);
      return () => talkers.delete(handler);
    },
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
