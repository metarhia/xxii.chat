const EVENTS = ['joined', 'message', 'closed'];

const unavailable = () => {
  const error = new Error('pairing/offline');
  error.code = 'pairing/offline';
  return error;
};

const createServerRelay = (connection) => {
  const handlers = new Map();
  let loading = null;
  let current = null;

  const load = async (server) => {
    if (!server?.active) throw unavailable();
    await server.load('pairing');
    const api = server.api.pairing;
    for (const name of EVENTS) {
      api.on(name, (data) => {
        if (connection() === server) handlers.get(name)?.(data);
      });
    }
    return api;
  };

  const unit = () => {
    const server = connection();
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

  const call = (name) => async (args) => (await unit())[name](args);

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
