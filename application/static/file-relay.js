import { coded } from './canonical.js';
import { checkRelay, createRelayUnit } from './relay-unit.js';
import { binaryNamespace, readBytes } from './binary-io.js';
import { MAX_CHUNK, blobIdOf } from './file-manifest.js';
import { Permissions } from './globalstorage.js';

const TRANSFER_BLOCK = 4 * 1024 * 1024;
const BLOB_LIMIT = MAX_CHUNK + 64 * 1024;

const codeOf = (error) => {
  const known = typeof error?.code === 'string' ? error.code : error?.message;
  return typeof known === 'string' ? known : 'protected/invalid';
};

const normalize = (error) => {
  if (error instanceof Error) {
    if (typeof error.code === 'string') return error;
    const status = typeof error.code === 'number' ? error.code : undefined;
    return Object.assign(new Error(error.message, { cause: error }), {
      name: error.name,
      code: codeOf(error),
      status,
    });
  }
  return coded(codeOf(error));
};

const createBlobRelay = (options) => {
  const { connection, storage, storageEnabled } = options;
  const { binary, sync } = storage;
  const unit = createRelayUnit('blob', 'sync/offline');

  const call = async (task) => {
    const server = connection();
    try {
      checkRelay(connection, server);
      const canStore = await storageEnabled?.();
      if (canStore === false) {
        throw new Error('protected/storage-disabled');
      }
      const api = await unit(server);
      checkRelay(connection, server);
      const answer = await task(api, server);
      checkRelay(connection, server);
      return answer;
    } catch (error) {
      throw normalize(error);
    }
  };

  const have = async (scope, ids) => {
    const found = await call((api) => api.have({ scope, ids }));
    return found.ids;
  };

  const namespaceOf = (scope, mode) =>
    binaryNamespace(`opaque-transit:${mode}:${scope}`);

  const withGrant = async (
    api,
    connection,
    request,
    local,
    signal,
    transfer,
  ) => {
    const grant = await api.transfer(request);
    if (grant.status === 'duplicate') return grant;
    const { token, reference } = grant;
    try {
      const size = reference?.size;
      if (!Number.isSafeInteger(size) || size < 1 || size > BLOB_LIMIT) {
        throw coded('protected/size');
      }
      const mode = request.mode === 'read' ? 'write' : 'read';
      const rule = {
        namespace: local.namespace,
        ids: [reference.digest],
        [mode]: true,
        sync: true,
      };
      const access = Permissions.local([rule], { signal });
      const options = { connection, token, access, signal };
      return await transfer(reference, options);
    } finally {
      await api.transfer({ mode: 'release', token, reference }).catch(() => {});
    }
  };

  const get = async (scope, id, signal) => {
    try {
      return await call(async (api, server) => {
        const namespace = await namespaceOf(scope, 'read');
        const request = { mode: 'read', scope, id };
        let bytes;
        let staged;
        try {
          await withGrant(
            api,
            server,
            request,
            { namespace },
            signal,
            async (ref, options) => {
              staged = { ...ref, namespace };
              const published = async (reference) => {
                const reader = await binary.openSealed(reference);
                try {
                  const source = reader.stream(0, reference.size, { signal });
                  bytes = await readBytes(source, reference.size);
                  const actual = await blobIdOf(bytes);
                  if (actual !== id) {
                    throw coded('protected/record');
                  }
                } finally {
                  await reader.close();
                }
              };
              return sync.download(ref, {
                ...options,
                destination: staged,
                published,
                retainPartial: false,
              });
            },
          );
          return bytes;
        } finally {
          if (staged) await binary.remove(staged).catch(() => {});
        }
      });
    } catch (error) {
      const failure = normalize(error);
      if (
        failure.status === 404 ||
        failure.code === 'protected/missing' ||
        failure.code === 'protected/storage-disabled'
      ) {
        return null;
      }
      throw failure;
    }
  };

  const put = async (scope, id, bytes, signal) => {
    if (
      !(bytes instanceof Uint8Array) ||
      bytes.length < 1 ||
      bytes.length > BLOB_LIMIT
    ) {
      throw coded('protected/size');
    }
    return call(async (api, server) => {
      signal?.throwIfAborted();
      const actual = await blobIdOf(bytes);
      if (actual !== id) throw coded('protected/record');
      const namespace = await namespaceOf(scope, 'write');
      signal?.throwIfAborted();
      const draft = await binary.open({ namespace, size: bytes.length });
      let reference;
      try {
        for (let offset = 0; offset < bytes.length; offset += TRANSFER_BLOCK) {
          await draft.write(
            bytes.subarray(offset, offset + TRANSFER_BLOCK),
            offset,
            { signal },
          );
        }
        reference = await draft.seal({ signal });
        const request = { mode: 'write', scope, id, reference };
        return await withGrant(
          api,
          server,
          request,
          reference,
          signal,
          async (ref, options) => {
            await sync.upload(ref, { ...options, source: reference });
            return { status: 'stored' };
          },
        );
      } finally {
        await draft.close();
        if (reference) await binary.remove(reference).catch(() => {});
        else await binary.discard({ namespace, id: draft.id }).catch(() => {});
      }
    });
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
