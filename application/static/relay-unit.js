import { coded } from './canonical.js';

const checkRelay = (connection, server) => {
  if (!server?.active || connection() !== server) {
    throw coded('sync/offline');
  }
};

const createRelayUnit = (name, offline, configure) => {
  let current = null;
  let loading = null;

  const load = async (server) => {
    if (!server?.active) throw coded(offline);
    await server.load(name);
    const api = server.api[name];
    return configure ? configure(api, server) : api;
  };

  return (server) => {
    if (server === current && loading) return loading;
    current = server;
    const pending = load(server).catch((error) => {
      if (loading === pending) loading = null;
      throw error;
    });
    loading = pending;
    return pending;
  };
};

export { checkRelay, createRelayUnit };
