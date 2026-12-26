import { coded } from './canonical.js';

const checkRelay = (connection, server) => {
  if (!server?.active || connection() !== server) {
    throw coded('sync/offline');
  }
};

const createRelayUnit = (name, offline, configure) => {
  let current = null;
  let loading = null;

  // A unit the connection has keeps it: a guest may not ask again
  const load = async (server) => {
    if (!server?.active) throw coded(offline);
    if (!server.api?.[name]) await server.load(name);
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

const callRelay = async (connection, load, task) => {
  const server = connection();
  checkRelay(connection, server);
  const api = await load(server);
  checkRelay(connection, server);
  const answer = await task(api, server);
  checkRelay(connection, server);
  return answer;
};

export { callRelay, checkRelay, createRelayUnit };
