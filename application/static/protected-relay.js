const unavailable = () => {
  const error = new Error('sync/offline');
  error.code = 'sync/offline';
  return error;
};

const createProtectedRelay = (connection) => {
  const handlers = new Set();
  const watchers = new Set();
  const talkers = new Set();
  let loading = null;
  let current = null;

  const load = async (server) => {
    if (!server?.active) throw unavailable();
    await server.load('protected');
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
    if (server !== current) {
      loading = null;
      current = server;
    }
    loading ??= load(server).catch((error) => {
      if (current === server) loading = null;
      throw error;
    });
    return loading;
  };

  const call = (name) => async (args) => {
    const server = connection();
    const api = await unit(server);
    if (connection() !== server || !server.active) throw unavailable();
    const result = await api[name](args);
    if (connection() !== server || !server.active) throw unavailable();
    return result;
  };

  return {
    available: () => connection()?.active === true,
    endpoint: () => connection()?.url ?? '',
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
