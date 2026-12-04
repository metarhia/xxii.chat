import { readFile, withFile } from './binary-io.js';
import { sha256Hex } from './hash.js';
import { isDeviceId, isHex64, isUserId } from './ids.js';
import { isHashObject } from './metautil.js';
import { rangeOf } from './recording-files.js';
import {
  ASSET_PREFIX,
  STUDIO_ASSET_PATH,
  UPLOAD_BLOCK,
  assetFields,
  isAssetId,
  studioAssetUrl,
} from './studio-assets.js';

const SETTINGS = 'local-studio-settings';
const ASSET = 'local-studio-asset';
const KEYS = new Set(['scenes', 'brand', 'music', 'texts']);
const MAX_SETTINGS = 128 * 1024;
const MAX_QUEUE = 32;
const PAGE = 64;
const UPLOAD_IDLE = 120000;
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
    throw new Error('Studio settings exceed the storage limit');
  }
  return values;
};

const matches = (record, lease) =>
  record?.entity === ASSET &&
  record.scope === lease.scope &&
  !record.deleted &&
  record.data.binary?.namespace === lease.scope &&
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

const readBlock = async (source, check) => {
  const block = new Uint8Array(source.size);
  let size = 0;
  for await (const chunk of source) {
    await check();
    if (!(chunk instanceof Uint8Array) || chunk.length > block.length - size) {
      throw new Error('Studio upload exceeds its declared size');
    }
    block.set(chunk, size);
    size += chunk.length;
  }
  if (size !== block.length) throw new Error('Studio upload is incomplete');
  await check();
  return block;
};

const createStudioStore = ({ replica, proxy, account, report }) => {
  const uploads = [null, null];
  const readers = new Map();
  let queue = Promise.resolve();
  let queued = 0;

  const commit = (action) => {
    if (queued >= MAX_QUEUE) {
      throw new Error('Studio storage is busy');
    }
    queued++;
    const operation = queue.then(action).finally(() => queued--);
    queue = operation.catch(() => {});
    return operation;
  };

  const leaseOf = async (expected = null) => {
    const own = await account();
    if (!isUserId(own?.userId) || !isDeviceId(own.deviceId)) {
      throw new Error('Studio account is unavailable');
    }
    const { userId, deviceId } = own;
    const owner = `${userId}/${deviceId}`;
    if (expected !== null && expected !== owner) {
      throw new Error('Studio account changed');
    }
    const scope = `local:studio:${userId}`;
    const key = await keyOf(scope);
    const check = async () => {
      const current = await account();
      if (current?.userId !== userId || current.deviceId !== deviceId) {
        throw new Error('Studio account changed');
      }
    };
    return { scope, key, owner, check };
  };

  const boundLease = async (owner) => {
    if (typeof owner !== 'string') {
      throw new Error('Studio account is required');
    }
    return leaseOf(owner);
  };

  const idOf = (lease) => `studio-settings-${lease.key}`;

  const settingsOf = async (lease) => {
    const record = await replica.read(idOf(lease));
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
    const page = await replica.query(
      {
        entity: ASSET,
        scope: lease.scope,
        limit: PAGE,
        sort: { field: 'created', order: 'asc' },
        offset: after ?? 0,
      },
      (record) => matches(record, lease),
    );
    await lease.check();
    return { items: page.records.map(assetView), cursor: page.nextOffset };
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
      valuesOf({ ...before.values, ...fields });
      const commands = [];
      if (Object.keys(fields).length > 0) {
        commands.push({
          op: 'assign',
          id: idOf(lease),
          entity: SETTINGS,
          scope: lease.scope,
          fields,
          expectedRevision: revision,
          sync: false,
        });
      }
      const asset = remove === null ? null : await replica.read(remove);
      if (matches(asset, lease)) {
        commands.push({
          op: 'evict-state',
          id: remove,
          entity: ASSET,
          scope: lease.scope,
          expectedRevision: asset.revision,
          sync: false,
        });
      }
      await lease.check();
      if (commands.length) await replica.mutate(commands);
      let warning = '';
      if (matches(asset, lease)) {
        const open = readers.get(remove);
        if (open) await Promise.allSettled([...open].map((stop) => stop()));
        try {
          await replica.binary.discard(asset.data.binary);
        } catch (error) {
          report(error);
          warning = error.message;
        }
      }
      await lease.check();
      return { warning };
    });
  };

  const clearTransfer = async (transfer, scope, sealed) => {
    let reference = sealed;
    await withFile(replica.binary, { id: transfer }, async (file) => {
      if (!reference) {
        const pending = await file.progress();
        if (pending.sealed && pending.namespace === scope) {
          const { digest, size } = pending.manifest;
          reference = { namespace: scope, digest, size };
        }
      }
      await file.abort();
    });
    if (reference) await replica.binary.discard(reference);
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
    const { signal } = abort;
    let upload;
    const closed = () => {
      abort.abort();
      return upload?.stop();
    };
    client.on('close', closed);
    try {
      const lease = await boundLease(input.owner);
      signal.throwIfAborted();
      const slot = uploads.indexOf(null);
      if (slot === -1) throw new Error('Studio uploads are busy');
      const { scope, key } = lease;
      const id = crypto.randomUUID();
      const transfer = `studio-upload-${key}-${slot}`;
      const check = async () => {
        await lease.check();
        signal.throwIfAborted();
      };
      const stop = () => {
        if (upload.closing) return upload.closing;
        abort.abort();
        clearTimeout(upload.timer);
        client.off('close', closed);
        upload.closing = (async () => {
          try {
            await upload.pending?.catch(() => {});
            if (upload.published) {
              await withFile(replica.binary, { id: transfer }, (file) =>
                file.abort(),
              );
            } else {
              await clearTransfer(transfer, scope, upload.sealed);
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
        transfer,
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
        await clearTransfer(transfer, scope);
        await check();
        await withFile(
          replica.binary,
          { id: transfer, namespace: scope },
          () => {},
        );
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
        async ({ offset, asset, transfer, check, signal }) => {
          const size = Math.min(UPLOAD_BLOCK, asset.size - offset);
          if (input.offset !== offset || size <= 0 || source.size !== size) {
            throw new Error('Invalid Studio upload block');
          }
          const stop = () => source.terminate().catch(() => {});
          signal.addEventListener('abort', stop, { once: true });
          try {
            const bytes = await readBlock(source, check);
            const next = await withFile(
              replica.binary,
              { id: transfer, signal },
              (file) => file.write(bytes, offset, { signal }),
            );
            if (next !== offset + size) {
              throw new Error('Unexpected Studio upload size');
            }
            upload.offset = next;
            return { offset: next };
          } finally {
            signal.removeEventListener('abort', stop);
          }
        },
      );
    } catch (error) {
      await source.terminate().catch(() => {});
      throw error;
    }
  };

  const finish = async (input, context) => {
    const upload = uploadOf(input, context);
    if (!upload) throw new Error('Studio upload is unavailable');
    return runUpload(
      upload,
      async ({ asset, lease, transfer, offset, check, signal }) => {
        const { name, type, size } = asset;
        const { scope } = lease;
        if (offset !== size) throw new Error('Studio upload is incomplete');
        const sealed = await withFile(
          replica.binary,
          { id: transfer, signal },
          (file) => file.seal({ signal }),
        );
        upload.sealed = sealed;
        const { digest } = sealed;
        if (sealed.namespace !== scope || sealed.size !== size) {
          throw new Error('Invalid Studio asset reference');
        }
        const key = await keyOf(`${scope}\0${digest}`);
        const id = ASSET_PREFIX + key;
        return commit(async () => {
          await check();
          const previous = await replica.read(id);
          if (matches(previous, lease)) {
            upload.published = true;
            return assetView(previous);
          }
          const record = await withFile(
            replica.binary,
            { id: transfer, signal },
            (file) =>
              replica.binary.publish(
                file,
                {
                  id,
                  entity: ASSET,
                  scope,
                  fields: { name, type, created: Date.now() },
                  sync: false,
                },
                { signal, confirm: check },
              ),
          );
          upload.published = true;
          await check();
          return assetView(record);
        });
      },
      true,
    );
  };

  const source = async (id) => {
    if (!isAssetId(id)) return null;
    const lease = await leaseOf();
    const record = await replica.read(id);
    if (!matches(record, lease)) return null;
    const { size, type: mime, checksum } = assetView(record);
    const authorize = async (candidate) => {
      await lease.check();
      return (
        matches(candidate, lease) &&
        candidate.data.binary.digest === checksum &&
        candidate.data.binary.size === size
      );
    };
    await withFile(replica.binary, { record: id, authorize }, (file) =>
      file.manifest(),
    );
    await lease.check();
    const read = async function* (offset, length, signal) {
      await lease.check();
      const abort = new AbortController();
      const active = signal
        ? AbortSignal.any([signal, abort.signal])
        : abort.signal;
      const bytes = readFile(
        replica.binary,
        { record: id, authorize, signal: active },
        { offset, length, signal: active },
      );
      const stop = async () => {
        abort.abort();
        await bytes.return().catch(() => {});
      };
      let list = readers.get(id);
      if (!list) {
        list = new Set();
        readers.set(id, list);
      }
      list.add(stop);
      try {
        for await (const block of bytes) {
          await lease.check();
          active.throwIfAborted();
          yield block;
        }
      } finally {
        await stop();
        list.delete(stop);
        if (list.size === 0) readers.delete(id);
      }
    };
    return { size, mime, read };
  };

  proxy.register('studiostore', {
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
  });
  return { source };
};

const isStudioAssetUrl = (url) =>
  url.origin === self.location.origin &&
  url.pathname.startsWith(STUDIO_ASSET_PATH);

const streamOf = (iterator) =>
  new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await iterator.next();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) {
        controller.error(error);
      }
    },
    cancel: () => iterator.return(),
  });

const serveStudioAsset = async (request, url, source) => {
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
    const asset = await source(id);
    if (!asset) return notFound();
    const { size, mime, read } = asset;
    const { start, end, status } = rangeOf(request.headers.get('Range'), size);
    const headers = new Headers({
      'Accept-Ranges': 'bytes',
      'Content-Type': mime,
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': `sandbox; default-src 'none'`,
      'X-Content-Type-Options': 'nosniff',
    });
    if (status === 416) {
      headers.set('Content-Range', `bytes */${size}`);
      return new Response(null, { status, headers });
    }
    const length = end - start + 1;
    headers.set('Content-Length', String(length));
    if (status === 206) {
      headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
    }
    const body =
      request.method === 'HEAD'
        ? null
        : streamOf(read(start, length, request.signal));
    return new Response(body, { status, headers });
  } catch {
    return notFound();
  }
};

export { createStudioStore, isStudioAssetUrl, serveStudioAsset };
