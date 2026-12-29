import {
  binaryNamespace,
  binaryReaders,
  readBytes,
  stopStream,
} from './binary-io.js';
import { codedError } from './coded-error.js';
import { serveMedia } from './globalstorage.js';
import { sha256Hex } from './hash.js';
import { isDeviceId, isHex64, isUserId } from './ids.js';
import { anySignal, isHashObject } from './metautil.js';
import {
  findProductRecord,
  productId,
  productRecord,
} from './storage-schema.js';
import {
  ASSET_PREFIX,
  STUDIO_ASSET_PATH,
  UPLOAD_BLOCK,
  assetFields,
  isAssetId,
  studioAssetUrl,
} from './studio-assets.js';
import { storageProducts } from './storage-products.js';
import { queueLock } from './queue-lock.js';

const SETTINGS = 'local-studio-settings';
const ASSET = 'local-studio-asset';
const KEYS = new Set(['scenes', 'brand', 'music', 'texts']);
const MAX_SETTINGS = 128 * 1024;
const MAX_QUEUE = 32;
const PAGE = 64;
const UPLOAD_IDLE = 120000;
const BUSY = 'studio.error.busy';
const ACCOUNT = 'studio.error.account';
const encoder = new TextEncoder();

const keyOf = (text) => sha256Hex(encoder.encode(text));

const conflict = () =>
  Object.assign(new Error('Studio settings changed'), { code: 409 });

const valuesOf = (values) => {
  if (
    !isHashObject(values) ||
    Object.keys(values).some((key) => !KEYS.has(key))
  ) {
    throw new Error('Invalid Studio settings');
  }
  if (encoder.encode(JSON.stringify(values)).length > MAX_SETTINGS) {
    throw codedError(
      'studio.error.limit',
      'Studio settings exceed the storage limit',
    );
  }
  return values;
};

const matches = (record, lease) =>
  record?.entity === ASSET &&
  record.scope === lease.scope &&
  !record.deleted &&
  record.data.binary?.namespace === lease.namespace &&
  isHex64(record.data.binary.digest);

const assetView = ({ id, data }) => {
  const { name, type, binary } = data;
  return {
    id,
    checksum: binary.digest,
    name,
    type,
    size: binary.size,
    url: studioAssetUrl(id),
  };
};

const createStudioStore = ({ storage, proxy, account, report }) => {
  const binary = storage.binary;
  const uploads = [null, null];
  const readers = binaryReaders();
  const commit = queueLock({
    limit: MAX_QUEUE,
    busy: () => codedError(BUSY, 'Studio storage is busy'),
  });

  const leaseOf = async (expected = null) => {
    const signal = account.signal?.();
    const own = await account();
    signal?.throwIfAborted();
    if (!isUserId(own?.userId) || !isDeviceId(own.deviceId)) {
      throw new Error('Studio account is unavailable');
    }
    const { userId, deviceId } = own;
    const owner = `${userId}/${deviceId}`;
    if (expected !== null && expected !== owner) {
      throw codedError(ACCOUNT, 'Studio account changed');
    }
    const scope = `local:studio:${userId}`;
    const key = await keyOf(scope);
    const check = async () => {
      const current = await account();
      if (current?.userId !== userId || current.deviceId !== deviceId) {
        throw codedError(ACCOUNT, 'Studio account changed');
      }
    };
    return {
      scope,
      namespace: await binaryNamespace(scope),
      key,
      owner,
      check,
      signal,
    };
  };

  const boundLease = async (owner) => {
    if (typeof owner !== 'string') {
      throw new Error('Studio account is required');
    }
    return leaseOf(owner);
  };

  const idOf = (lease) => `studio-settings-${lease.key}`;
  const find = (lease, entity, id) =>
    findProductRecord(storage, id, { entity, scope: lease.scope });
  const products = storageProducts(storage);
  const set = async (lease, entity, id, data, revision) => {
    const { scope, signal } = lease;
    const recordId = productId(entity, scope, id);
    const options = { revision, signal, sync: 'local' };
    const expected = await products.set(entity, scope, id, data, options);
    if (!expected) throw conflict();
    return { id, recordId, entity, scope, revision: expected, data };
  };

  const settingsOf = async (lease) => {
    const record = await find(lease, SETTINGS, idOf(lease));
    if (
      record &&
      (record.entity !== SETTINGS || record.scope !== lease.scope)
    ) {
      throw new Error('Studio settings are unavailable');
    }
    await lease.check();
    return {
      owner: lease.owner,
      revision: record?.revision ?? null,
      values: record?.data ?? {},
    };
  };

  const list = async ({ owner, after = null } = {}) => {
    const lease = await boundLease(owner);
    const offset = after ?? 0;
    const page = await storage.query({
      entity: ASSET,
      scope: lease.scope,
      limit: PAGE,
      sort: 'created',
      offset,
    });
    await lease.check();
    const items = page.items
      .map(productRecord)
      .filter((record) => matches(record, lease))
      .map(assetView);
    const next = offset + page.items.length;
    const isLast =
      page.total === null ? page.items.length < PAGE : next >= page.total;
    return { items, cursor: isLast ? null : next };
  };

  const save = async ({ owner, revision, values, remove = null } = {}) => {
    const lease = await boundLease(owner);
    const fields = valuesOf(values);
    if (remove !== null && !isAssetId(remove)) {
      throw new Error('Invalid Studio asset');
    }
    return commit(async () => {
      const before = await settingsOf(lease);
      if (before.revision !== revision) throw conflict();
      const data = valuesOf({ ...before.values, ...fields });
      if (Object.keys(fields).length > 0) {
        await lease.check();
        await set(lease, SETTINGS, idOf(lease), data, revision);
      }
      const asset = remove === null ? null : await find(lease, ASSET, remove);
      await lease.check();
      if (matches(asset, lease)) {
        await readers.cancel(remove);
        const removed = await storage.delete(asset.recordId, {
          entity: ASSET,
          scope: lease.scope,
          revision: asset.revision,
          signal: lease.signal,
          sync: 'local',
        });
        if (!removed) throw conflict();
        const reference = asset.data.binary;
        await storage.collectBinary(reference.namespace, {
          references: [reference],
          signal: lease.signal,
        });
      }
      await lease.check();
      return { warning: '' };
    });
  };

  const uploadOf = ({ owner, upload } = {}, { client }) =>
    uploads.find(
      (value) =>
        value &&
        value.id === upload &&
        value.lease.owner === owner &&
        value.client === client,
    );

  const runUpload = async (upload, action, finish = false) => {
    if (upload.pending || upload.closing) {
      throw new Error('Studio upload is busy');
    }
    clearTimeout(upload.timer);
    const operation = Promise.resolve().then(async () => {
      await upload.check();
      return action(upload);
    });
    upload.pending = operation;
    upload.timer = setTimeout(upload.stop, UPLOAD_IDLE);
    let failed = true;
    try {
      const result = await operation;
      failed = false;
      return result;
    } finally {
      clearTimeout(upload.timer);
      upload.pending = null;
      if (finish || failed || upload.closing) await upload.stop();
      else upload.timer = setTimeout(upload.stop, UPLOAD_IDLE);
    }
  };

  const begin = async (input, { client }) => {
    const asset = assetFields(input);
    const abort = new AbortController();
    let upload;
    const closed = () => {
      abort.abort();
      return upload?.stop();
    };
    client.on('close', closed);
    try {
      const lease = await boundLease(input.owner);
      const signal = anySignal(abort.signal, lease.signal);
      signal.throwIfAborted();
      const slot = uploads.indexOf(null);
      if (slot === -1) throw codedError(BUSY, 'Studio uploads are busy');
      const { namespace } = lease;
      const id = crypto.randomUUID();
      const check = async () => {
        await lease.check();
        signal.throwIfAborted();
        return true;
      };
      const stop = () => {
        if (upload.closing) return upload.closing;
        abort.abort();
        clearTimeout(upload.timer);
        client.off('close', closed);
        upload.closing = (async () => {
          try {
            await upload.pending?.catch(() => {});
            const file = upload.file;
            await file?.close();
            if (file && !upload.published) {
              await binary.discard({ namespace, id: file.id });
            }
          } catch (error) {
            report(error);
          } finally {
            uploads[slot] = null;
          }
        })();
        return upload.closing;
      };
      upload = {
        id,
        asset,
        lease,
        check,
        signal,
        client,
        stop,
        offset: 0,
      };
      uploads[slot] = upload;
      await runUpload(upload, async () => {
        await check();
        upload.file = await binary.open({
          namespace,
          size: asset.size,
          signal,
        });
      });
      return { upload: id };
    } catch (error) {
      client.off('close', closed);
      throw error;
    }
  };

  const append = async (input, context) => {
    const source = context.getStream(input?.id);
    try {
      const upload = uploadOf(input, context);
      if (!upload) throw new Error('Studio upload is unavailable');
      return await runUpload(
        upload,
        async ({ offset, asset, file, check, signal }) => {
          const size = Math.min(UPLOAD_BLOCK, asset.size - offset);
          if (input.offset !== offset || size <= 0 || source.size !== size) {
            throw new Error('Invalid Studio upload block');
          }
          const stop = () => stopStream(source);
          signal.addEventListener('abort', stop, { once: true });
          try {
            const bytes = await readBytes(source, size, check);
            await check();
            const next = await file.write(bytes, offset, { signal });
            if (next.length !== offset + size) {
              throw new Error('Unexpected Studio upload size');
            }
            upload.offset = next.length;
            return { offset: next.length };
          } finally {
            signal.removeEventListener('abort', stop);
          }
        },
      );
    } catch (error) {
      await stopStream(source);
      throw error;
    }
  };

  const finish = async (input, context) => {
    const upload = uploadOf(input, context);
    if (!upload) throw new Error('Studio upload is unavailable');
    return runUpload(
      upload,
      async ({ asset, lease, file, offset, check, signal }) => {
        const { name, type, size } = asset;
        const { scope } = lease;
        if (offset !== size) throw new Error('Studio upload is incomplete');
        let record;
        await file.seal({
          signal,
          authorize: check,
          published: (binary) =>
            commit(async () => {
              await check();
              const key = await keyOf(`${scope}\0${binary.digest}`);
              const id = ASSET_PREFIX + key;
              const previous = await find(lease, ASSET, id);
              const data = { name, type, created: Date.now(), binary };
              record = matches(previous, lease)
                ? previous
                : await set(lease, ASSET, id, data, previous?.revision ?? null);
              upload.published = true;
            }),
        });
        await check();
        return assetView(record);
      },
      true,
    );
  };

  const source = async (id) => {
    if (!isAssetId(id)) return null;
    const lease = await leaseOf();
    const record = await find(lease, ASSET, id);
    if (!matches(record, lease)) return null;
    await lease.check();
    return async (request, waitUntil) => {
      let lifetime;
      const reading = readers.track(id, [lease.signal], () => lifetime);
      const hold = (promise) => {
        lifetime = promise;
        const settled = promise.finally(reading.close);
        waitUntil?.(settled);
      };
      const authorize = async () => {
        await lease.check();
        const current = await storage.readRecord(record.recordId);
        return current?.revision === record.revision;
      };
      try {
        return await serveMedia(binary, request, record.data.binary, {
          signal: reading.signal,
          contentType: record.data.type,
          waitUntil: hold,
          authorize,
        });
      } finally {
        if (!lifetime) await reading.close();
      }
    };
  };

  const api = {
    settings: async () => settingsOf(await leaseOf()),
    assets: list,
    save,
    begin,
    append,
    finish,
    cancel: async (input, context) => {
      await uploadOf(input, context)?.stop();
      return true;
    },
  };
  proxy.register('studiostore', api);
  const close = async () => {
    await Promise.allSettled(uploads.map((upload) => upload?.stop()));
  };

  return { source, close };
};

const isStudioAssetUrl = (url) =>
  url.origin === self.location.origin &&
  url.pathname.startsWith(STUDIO_ASSET_PATH);

const serveStudioAsset = async (request, url, source, { waitUntil } = {}) => {
  const notFound = () =>
    new Response(null, {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
    });
  if (
    !['GET', 'HEAD'].includes(request.method) ||
    request.mode === 'navigate'
  ) {
    return notFound();
  }
  const id = url.pathname.slice(STUDIO_ASSET_PATH.length);
  try {
    const serve = await source(id);
    if (!serve) return notFound();
    const response = await serve(request, waitUntil);
    response.headers.set(
      'Content-Security-Policy',
      `sandbox; default-src 'none'`,
    );
    response.headers.set('X-Content-Type-Options', 'nosniff');
    return response;
  } catch {
    return notFound();
  }
};

export { createStudioStore, isStudioAssetUrl, serveStudioAsset };
