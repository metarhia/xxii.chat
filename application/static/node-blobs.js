import { coded } from './canonical.js';
import { checkRelay, createRelayUnit } from './relay-unit.js';
import {
  binaryId,
  binaryNamespace,
  leasedBinarySources,
  readBytes,
  writeBytes,
} from './binary-io.js';
import { Permissions } from './globalstorage.js';
import { MetacomError } from './metacom.js';
import { pause } from './query-pages.js';

const TRANSIT = 'local:file-transit';
const MISSING = new Set(['protected/missing', 'blob/missing', 'files/unknown']);
const AWAY = new Set(['sync/offline', 'protected/size']);
const BUSY = new Set(['blob/busy', 'chats/rate']);
const PAUSE_MS = 1000;
const MAX_PAUSE_MS = 30_000;
const RENEW_MS = 100_000;
const RECOVER_BYTES = 64 * 1024 * 1024;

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

const isMissing = (error) => error.status === 404 || MISSING.has(error.code);

const isAway = (error) =>
  error instanceof MetacomError || AWAY.has(error?.code);

const isBusy = (error) => BUSY.has(error?.code);

const repeat = async (attempt, signal, onWait) => {
  let waits = 0;
  for (;;) {
    const started = Date.now();
    try {
      return await attempt();
    } catch (error) {
      if (signal?.aborted) throw error;
      if (isBusy(error)) {
        onWait?.();
        await pause(Math.min(MAX_PAUSE_MS, PAUSE_MS * 2 ** waits++), signal);
        continue;
      }
      const isLong = Date.now() - started >= RENEW_MS;
      if (error.away !== true || !isLong) throw error;
    }
  }
};

const createNodeBlobs = (options) => {
  const { connection, guest = connection, storage } = options;
  const { report = () => {} } = options;
  const { binary, sync } = storage;
  const unit = createRelayUnit('blob', 'sync/offline');
  const links = createRelayUnit('files', 'sync/offline');
  const transfers = createRelayUnit('globalstorage', 'sync/offline');
  const acquire = leasedBinarySources(binary, report);

  const call = async (task, link = connection) => {
    const server = link();
    try {
      checkRelay(link, server);
      const api = await unit(server);
      checkRelay(link, server);
      const answer = await task(api, server);
      checkRelay(link, server);
      return answer;
    } catch (error) {
      const failed = normalize(error);
      if (isAway(error)) failed.away = true;
      throw failed;
    }
  };

  const accessOf = (namespace, reference, right, signal) => {
    const rule = { namespace, ids: [binaryId(reference)], [right]: true };
    return Permissions.local([rule], { signal });
  };

  const release = (api, grant) =>
    api
      .transfer({ mode: 'release', ...grant })
      .catch(() => false)
      .then(() => undefined);

  const recover = async (server, grant, source, signal) => {
    const { reference, token } = grant;
    if (source.size <= RECOVER_BYTES) return;
    const api = await transfers(server);
    const manifest = await binary.manifest(source);
    const args = { token, reference, manifest };
    for (let at = RECOVER_BYTES; at < source.size; at += RECOVER_BYTES) {
      signal?.throwIfAborted();
      checkRelay(connection, server);
      const ranges = await api.prepare(args, { signal });
      if (ranges.length === 0) break;
    }
  };

  // `op` is the signed entry, for a file of the contact's entry or on the
  // contact's node
  const put = (chat, operation, item, options) =>
    call(async (api, server) => {
      const { id, size } = item;
      const { signal, op = '' } = options;
      const reference = { hash: 'sha256', digest: id, size };
      const request = { chat, operation, mode: 'write', id, reference };
      const grant = await api.transfer(op ? { ...request, op } : request);
      if (grant.status === 'duplicate') return 'duplicate';
      const { token } = grant;
      try {
        const source = await item.open();
        try {
          const { namespace } = source.reference;
          const access = accessOf(namespace, grant.reference, 'read', signal);
          await recover(server, grant, source.reference, signal);
          await sync.upload(grant.reference, {
            connection: server,
            token,
            access,
            signal,
            source: source.reference,
          });
          return 'stored';
        } finally {
          await source.close();
        }
      } finally {
        await release(api, { token, reference: grant.reference });
      }
    });

  const transit = async (namespace, bytes, signal) => {
    const draft = await binary.open({ namespace, size: bytes.length, signal });
    try {
      await writeBytes(draft, bytes, 0, { signal });
      return await draft.seal({ signal });
    } finally {
      await draft.close();
      await binary.discard({ namespace, id: draft.id }).catch(() => {});
    }
  };

  const putBytes = (chat, operation, id, bytes, options = {}) => {
    const { signal } = options;
    const open = async () => {
      const namespace = await binaryNamespace(TRANSIT);
      const leased = await acquire(namespace, id, () =>
        transit(namespace, bytes, signal),
      );
      if (!leased) throw coded('protected/record');
      return leased;
    };
    const item = { id, size: bytes.length, open };
    return repeat(() => put(chat, operation, item, options), signal);
  };

  const copy = (chat, operation, from, ids, options = {}) => {
    const { signal } = options;
    const request = { chat, operation, from, ids };
    const attempt = () => call((api) => api.copy(request));
    return repeat(attempt, signal);
  };

  const download = (id, namespace, options) =>
    call(async (api, server) => {
      const { signal, limit, published, grantOf } = options;
      const grant = await grantOf(api, server);
      const { token, reference } = grant;
      try {
        const { hash, digest, size } = reference ?? {};
        const isSize = Number.isSafeInteger(size) && size > 0 && size <= limit;
        if (hash !== 'sha256' || digest !== id || !isSize) {
          throw coded('protected/size');
        }
        const access = accessOf(namespace, reference, 'write', signal);
        const destination = { ...reference, namespace };
        await sync.download(reference, {
          connection: server,
          token,
          access,
          signal,
          destination,
          published,
        });
        return size;
      } finally {
        await release(api, { token, reference });
      }
    }, options.link);

  const fetchTo = async (id, namespace, options) => {
    const attempt = () => download(id, namespace, options);
    try {
      return await repeat(attempt, options.signal, options.onWait);
    } catch (error) {
      if (isMissing(error)) return 0;
      throw error;
    }
  };

  const fetchBlob = async (id, options) => {
    const { limit, signal, onWait, grantOf, link } = options;
    const namespace = await binaryNamespace(TRANSIT);
    let bytes = null;
    let stored = null;
    const published = async (reference) => {
      stored = reference;
      const reader = await binary.openSealed(reference);
      try {
        const source = reader.stream(0, reference.size, { signal });
        bytes = await readBytes(source, reference.size);
      } finally {
        await reader.close();
      }
    };
    try {
      const asked = { signal, limit, published, onWait, grantOf, link };
      await fetchTo(id, namespace, asked);
      return bytes;
    } finally {
      if (stored) await binary.remove(stored).catch(() => {});
    }
  };

  const get = (chat, id, options) => {
    const { operation = '' } = options;
    const read = { chat, mode: 'read', id };
    const asked = operation ? { ...read, operation } : read;
    const grantOf = (api) => api.transfer(asked);
    return fetchBlob(id, { ...options, grantOf });
  };

  const linked = (token, id, options) => {
    const grantOf = async (api, server) => {
      const files = await links(server);
      return files.linked({ token, id });
    };
    return fetchBlob(id, { ...options, grantOf, link: guest });
  };

  const filesCall = (method, args) =>
    call(async (api, server) => {
      const files = await links(server);
      return files[method](args);
    });

  const collect = async (draftsBefore) => {
    const namespace = await binaryNamespace(TRANSIT);
    await storage.collectBinary(namespace, { references: [], draftsBefore });
  };

  return {
    available: () => connection()?.active === true,
    reachable: () => guest()?.active === true,
    putBytes,
    copy,
    get,
    linked,
    link: (args) => filesCall('link', args),
    unlink: (args) => filesCall('unlink', args),
    collect,
  };
};

export { createNodeBlobs };
