const unavailable = () => {
  const error = new Error('sync/offline');
  error.code = 'sync/offline';
  return error;
};

const codeOf = (error) => {
  const known = typeof error?.code === 'string' ? error.code : error?.message;
  return typeof known === 'string' ? known : 'protected/invalid';
};

const normalize = (error) => {
  if (error instanceof Error) {
    error.code = codeOf(error);
    return error;
  }
  const result = new Error(codeOf(error));
  result.code = result.message;
  return result;
};

const createBlobRelay = (options) => {
  const { connection, send, read, storageEnabled } = options;
  let loading = null;
  let current = null;

  const load = async (server) => {
    if (!server?.active) throw unavailable();
    await server.load('blob');
    return server.api.blob;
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

  const check = (server) => {
    if (!server?.active || connection() !== server) throw unavailable();
  };

  const call = async (task) => {
    const server = connection();
    try {
      check(server);
      const canStore = await storageEnabled?.();
      if (canStore === false) {
        throw new Error('protected/storage-disabled');
      }
      const api = await unit(server);
      check(server);
      const answer = await task(api, server);
      check(server);
      return answer;
    } catch (error) {
      throw normalize(error);
    }
  };

  const have = async (scope, ids) => {
    const found = await call((api) => api.have({ scope, ids }));
    return found.ids;
  };

  const get = async (scope, id, signal) => {
    try {
      const blob = await call((api, server) =>
        read(server, (stream) => api.get({ scope, id, stream }), signal),
      );
      return new Uint8Array(await blob.arrayBuffer());
    } catch (error) {
      const failure = normalize(error);
      if (
        failure.code === 'protected/missing' ||
        failure.code === 'protected/storage-disabled'
      ) {
        return null;
      }
      throw failure;
    }
  };

  const put = async (scope, id, bytes) => {
    const blob = new Blob([bytes]);
    return call((api, server) =>
      send(server, blob, (stream) => api.put({ scope, id, stream })),
    );
  };

  const list = (scope, after) => call((api) => api.list({ scope, after }));

  const remove = (scope, ids) => call((api) => api.remove({ scope, ids }));

  return {
    available: () => connection()?.active === true,
    have,
    get,
    put,
    list,
    remove,
  };
};

export { codeOf, createBlobRelay };
