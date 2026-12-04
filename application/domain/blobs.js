const ENTITY = 'opaque-blob';
const SCOPE = 'local:opaque-blobs:';
const BLOB = /^[0-9a-f]{64}$/;
const CHUNK = 4 * 1024 * 1024;
const PAGE = 100;
const BATCH = 64;
const ACTIVE_LIMIT = 32;
const UPLOAD_MS = 120_000;
const CAPABILITIES = {
  personal: {
    write: ['write-personal', 'store-ciphertext'],
    read: ['read-personal', 'store-ciphertext'],
  },
  direct: {
    write: ['send-message', 'store-ciphertext'],
    read: ['read-direct', 'store-ciphertext'],
  },
};

const fail = (code) => new DomainError(code);
const isFailure = (value) => value instanceof DomainError;
const isId = (id) => typeof id === 'string' && BLOB.test(id);
const isIds = (ids) =>
  Array.isArray(ids) &&
  ids.length <= config.protected.blobBatch &&
  ids.every(isId);

const hashOf = (text) =>
  node.crypto.createHash('sha256').update(text).digest('hex');
const scopeOf = (text) => `${SCOPE}${hashOf(text)}`;
const keyOf = (scope, id) => {
  const hash = hashOf(`${scope}:${id}`);
  return `opaque-blob-${hash}`;
};
const transferOf = (key) => `upload-${key}`;
const replicaOf = () => db.globalstorage.replica;

const discardTransfer = async (replica, id) => {
  const file = await replica.binary.open({ id });
  if (!file) return;
  try {
    await file.abort();
  } finally {
    await file.close();
  }
};

const stop = async (stream) => {
  try {
    await stream?.terminate();
  } catch {
    // A disconnected peer has already released the stream.
  }
};

const isScope = (scope) =>
  typeof scope === 'string' &&
  scope.startsWith(SCOPE) &&
  isId(scope.slice(SCOPE.length));

const matches = (record, scope, opaqueId) =>
  record?.entity === ENTITY &&
  record.scope === scope &&
  !record.deleted &&
  record.data?.opaqueId === opaqueId &&
  record.data.binary?.namespace === scope;

const recordOf = async (scope, id) => {
  const record = await replicaOf().read(keyOf(scope, id));
  return matches(record, scope, id) ? record : null;
};

const requestedRange = (size, { offset = 0, length = size - offset }) => {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length < 0 ||
    offset > size ||
    length > size - offset
  ) {
    throw fail('protected/invalid');
  }
  return { offset, length };
};

const leaseOf = (client, found, mode) => {
  const { scope, principal, capability } = found;
  const namespace = scopeOf(scope.text);
  const same = (next) =>
    next &&
    next.sessionId === principal.sessionId &&
    next.deviceId === principal.deviceId &&
    next.userId === principal.userId;
  const authenticate = () => {
    if (!config.protected.persist) throw fail('protected/storage-disabled');
    if (!same(domain.auth.principal(client))) throw fail('auth/required');
  };
  const check = async () => {
    authenticate();
    const result = await domain.protected.authorize(
      client,
      scope.text,
      mode,
      CAPABILITIES,
    );
    if (isFailure(result)) throw result;
    if (!same(result.principal)) throw fail('auth/required');
    authenticate();
  };
  const confirm = async () => {
    authenticate();
    const result = await domain.auth.require(client, capability, scope);
    if (isFailure(result)) throw result;
    if (!same(result)) throw fail('auth/required');
    if (scope.class === 'direct') {
      const talks = domain.conversation;
      if (
        !talks.established(scope.conversation) ||
        !talks.involves(scope.conversation, principal.userId)
      ) {
        throw fail('protected/forbidden');
      }
    }
    authenticate();
  };
  return { scope, namespace, check, confirm };
};

const isMissing = (error) =>
  error.message === 'Sealed binary file is missing' ||
  error.message === 'Binary resource is unavailable';

const readAuthorizer = (lease, id) => async (record) => {
  await lease.check();
  return matches(record, lease.namespace, id);
};

const upload = async (lease, stream, file, sealed, signal) => {
  const { canonical } = domain.protected.library();
  const hash = node.crypto.createHash('sha256');
  hash.update(canonical.prefix('file-blob'));
  let offset = 0;
  for await (const chunk of stream) {
    signal.throwIfAborted();
    await lease.check();
    if (
      !node.util.types.isUint8Array(chunk) ||
      chunk.length > stream.size - offset
    ) {
      throw fail('protected/size');
    }
    hash.update(chunk);
    if (!sealed) {
      for (let start = 0; start < chunk.length; start += CHUNK) {
        await file.write(chunk.subarray(start, start + CHUNK), offset + start, {
          signal,
        });
      }
    }
    offset += chunk.length;
  }
  signal.throwIfAborted();
  if (offset !== stream.size) throw fail('protected/record');
  return hash.digest('hex');
};

({
  usage: new Map(),
  tails: new Map(),
  readers: new Map(),
  reading: 0,
  queued: 0,

  validRecord(record, data) {
    const { id, scope, entity, deleted } = record;
    if (
      !config.protected.persist ||
      entity !== ENTITY ||
      deleted ||
      !isScope(scope)
    ) {
      return false;
    }
    const { opaqueId, binary } = data;
    if (Object.keys(data).length === 0) {
      return /^opaque-blob-[a-f0-9]{64}$/.test(id);
    }
    return (
      isId(opaqueId) &&
      id === keyOf(scope, opaqueId) &&
      binary?.namespace === scope &&
      isId(binary.digest) &&
      Number.isSafeInteger(binary.size) &&
      binary.size > 0 &&
      binary.size <= config.protected.blobBytes &&
      Object.keys(data).length === 2 &&
      Object.keys(binary).length === 3
    );
  },

  async authorize(client, text, mode) {
    if (!config.protected.persist) return fail('protected/storage-disabled');
    const found = await domain.protected.authorize(
      client,
      text,
      mode,
      CAPABILITIES,
    );
    if (isFailure(found)) return found;
    domain.protected.touch(client, 1);
    return leaseOf(client, found, mode);
  },

  serial(scope, task) {
    const service = domain.blobs;
    if (service.queued >= ACTIVE_LIMIT) throw fail('protected/rate');
    const previous = service.tails.get(scope) ?? Promise.resolve();
    service.queued++;
    const current = previous.then(task).finally(() => service.queued--);
    const tail = current.catch(() => {});
    service.tails.set(scope, tail);
    return current.finally(() => {
      if (service.tails.get(scope) === tail) service.tails.delete(scope);
    });
  },

  async stats(scope) {
    const service = domain.blobs;
    const { usage } = service;
    let found = usage.get(scope);
    if (!found) {
      const sum = { count: 0, bytes: 0 };
      let after = null;
      do {
        const filters =
          after === null ? [] : [{ field: 'id', op: 'gt', value: after }];
        const { records, nextOffset } = await replicaOf().query({
          entity: ENTITY,
          scope,
          filters,
          limit: PAGE,
        });
        for (const record of records) {
          if (!service.validRecord(record, record.data)) {
            throw fail('protected/invalid');
          }
          sum.count++;
          sum.bytes += record.data.binary.size;
        }
        after = nextOffset === null ? null : records.at(-1).id;
      } while (after !== null);
      found = sum;
    }
    usage.delete(scope);
    usage.set(scope, found);
    if (usage.size > config.protected.scopes) {
      usage.delete(usage.keys().next().value);
    }
    return found;
  },

  async have(client, args) {
    try {
      const { scope, ids = [] } = args ?? {};
      const lease = await domain.blobs.authorize(client, scope, 'read');
      if (isFailure(lease)) return lease;
      if (!isIds(ids)) return fail('protected/size');
      const present = [];
      for (const id of ids) {
        const record = await recordOf(lease.namespace, id);
        if (!record) continue;
        try {
          const file = await replicaOf().binary.open({
            record: record.id,
            authorize: readAuthorizer(lease, id),
          });
          await file.close();
          present.push(id);
        } catch (error) {
          if (!isMissing(error)) throw error;
        }
      }
      await lease.check();
      return { ids: present };
    } catch (error) {
      return isFailure(error) ? error : fail('protected/invalid');
    }
  },

  async list(client, args) {
    try {
      const { scope, after = '', limit } = args ?? {};
      const lease = await domain.blobs.authorize(client, scope, 'read');
      if (isFailure(lease)) return lease;
      if (after !== '' && !isId(after)) return fail('protected/invalid');
      const size =
        Number.isSafeInteger(limit) && limit > 0
          ? limit
          : config.protected.blobPage;
      const max = Math.min(size, config.protected.blobPage);
      return await domain.blobs.serial(lease.namespace, async () => {
        await lease.check();
        const { count, bytes } = await domain.blobs.stats(lease.namespace);
        const ids = [];
        const filters =
          after === '' ? [] : [{ field: 'opaqueId', op: 'gt', value: after }];
        let offset = 0;
        do {
          const { records, nextOffset } = await replicaOf().query({
            entity: ENTITY,
            scope: lease.namespace,
            limit: Math.min(PAGE, max - ids.length),
            sort: { field: 'opaqueId', order: 'asc' },
            filters,
            offset,
          });
          for (const record of records) ids.push(record.data.opaqueId);
          offset = nextOffset;
        } while (offset !== null && ids.length < max);
        await lease.check();
        const next = offset === null ? null : ids.at(-1);
        return { ids, next, total: count, bytes };
      });
    } catch (error) {
      return isFailure(error) ? error : fail('protected/invalid');
    }
  },

  async put(client, args, stream) {
    const { scope, id } = args ?? {};
    const signal = AbortSignal.timeout(UPLOAD_MS);
    const abort = () => stop(stream);
    signal.addEventListener('abort', abort, { once: true });
    try {
      const lease = await domain.blobs.authorize(client, scope, 'write');
      if (isFailure(lease)) throw lease;
      if (!isId(id) || !Number.isSafeInteger(stream?.size) || stream.size < 1) {
        throw fail('protected/invalid');
      }
      if (stream.size > config.protected.blobBytes) {
        throw fail('protected/size');
      }
      return await domain.blobs.serial(lease.namespace, () =>
        domain.blobs.store(lease, id, stream, signal),
      );
    } catch (error) {
      await stop(stream);
      return isFailure(error) ? error : fail('protected/invalid');
    } finally {
      signal.removeEventListener('abort', abort);
    }
  },

  async store(lease, id, stream, signal) {
    signal.throwIfAborted();
    await lease.check();
    const service = domain.blobs;
    const scope = lease.namespace;
    const key = keyOf(scope, id);
    const transfer = transferOf(key);
    if (await recordOf(scope, id)) {
      await discardTransfer(replicaOf(), transfer).catch(() => {});
      await stop(stream);
      return { status: 'duplicate' };
    }
    const state = await service.stats(scope);
    const { blobScopeCount, blobScopeBytes } = config.protected;
    if (
      state.count >= blobScopeCount ||
      state.bytes + stream.size > blobScopeBytes
    ) {
      throw fail('protected/quota');
    }
    const registered = await domain.protected.registerScope(lease.scope);
    if (isFailure(registered)) throw registered;
    const replica = replicaOf();
    const file = await replica.binary.open({
      id: transfer,
      namespace: scope,
      signal,
    });
    let publishing = false;
    let sealed = false;
    try {
      const progress = await file.progress();
      sealed = progress.sealed;
      if (progress.size > stream.size) throw fail('protected/record');
      const digest = await upload(lease, stream, file, sealed, signal);
      if (digest !== id) {
        throw fail('protected/record');
      }
      await lease.check();
      publishing = true;
      await replica.binary.publish(
        file,
        {
          id: key,
          entity: ENTITY,
          scope,
          fields: { opaqueId: id },
          sync: false,
        },
        { signal, confirm: lease.confirm },
      );
      state.count++;
      state.bytes += stream.size;
      return { status: 'stored' };
    } catch (error) {
      if (publishing) {
        service.usage.delete(scope);
      } else if (!sealed) {
        await file.abort().catch(() => {});
      }
      throw error;
    } finally {
      await file.close();
    }
  },

  async get(client, args) {
    try {
      const { scope, id, stream: streamId } = args ?? {};
      const lease = await domain.blobs.authorize(client, scope, 'read');
      if (isFailure(lease)) return lease;
      if (!isId(id)) return fail('protected/invalid');
      const record = await recordOf(lease.namespace, id);
      if (!record) return fail('protected/missing');
      const { size } = record.data.binary;
      const range = requestedRange(size, args);
      const service = domain.blobs;
      if (service.reading >= ACTIVE_LIMIT) return fail('protected/rate');
      const control = new AbortController();
      const { signal } = control;
      let file;
      try {
        file = await replicaOf().binary.open({
          record: record.id,
          authorize: readAuthorizer(lease, id),
          signal,
        });
      } catch (error) {
        if (isMissing(error)) return fail('protected/missing');
        throw error;
      }
      let target;
      try {
        if (service.reading >= ACTIVE_LIMIT) {
          await file.close();
          return fail('protected/rate');
        }
        target = client.createStream(id, range.length, streamId);
      } catch (error) {
        await file.close();
        throw error;
      }
      const source = file.read({ ...range, signal });
      const close = async () => {
        control.abort();
        await Promise.allSettled([stop(target), source.return()]);
        await file.close();
      };
      let readers = service.readers.get(record.id);
      if (!readers) {
        readers = new Set();
        service.readers.set(record.id, readers);
      }
      readers.add(close);
      service.reading++;
      const { sendBinaryStream } = npm.globalstorage;
      sendBinaryStream(target, source, {
        length: range.length,
        signal,
        check: lease.check,
        finish: lease.check,
      })
        .catch(close)
        .finally(async () => {
          await file.close();
          readers.delete(close);
          service.reading--;
          if (readers.size === 0) service.readers.delete(record.id);
        })
        .catch(() => {});
      return { id: target.id, size: range.length };
    } catch (error) {
      return isFailure(error) ? error : fail('protected/invalid');
    }
  },

  async remove(client, args) {
    try {
      const { scope, ids = [] } = args ?? {};
      const lease = await domain.blobs.authorize(client, scope, 'write');
      if (isFailure(lease)) return lease;
      if (!isIds(ids)) return fail('protected/size');
      const service = domain.blobs;
      const namespace = lease.namespace;
      return await service.serial(namespace, async () => {
        const replica = replicaOf();
        const state = await service.stats(namespace);
        const known = [];
        for (const id of new Set(ids)) {
          const record = await recordOf(namespace, id);
          if (record) known.push(record);
        }
        let removed = 0;
        try {
          for (let offset = 0; offset < known.length; offset += BATCH) {
            const records = known.slice(offset, offset + BATCH);
            await lease.check();
            await replica.mutate(
              records.map(({ id, revision }) => ({
                op: 'evict-state',
                id,
                entity: ENTITY,
                scope: namespace,
                sync: false,
                expectedRevision: revision,
              })),
              { confirm: lease.confirm },
            );
            for (const { id, data } of records) {
              const readers = service.readers.get(id);
              if (readers) {
                await Promise.allSettled([...readers].map((close) => close()));
              }
              const transfer = transferOf(id);
              await discardTransfer(replica, transfer);
              await replica.binary.discard(data.binary);
              state.count--;
              state.bytes -= data.binary.size;
              removed++;
            }
          }
        } catch (error) {
          service.usage.delete(namespace);
          throw error;
        }
        return { removed };
      });
    } catch (error) {
      return isFailure(error) ? error : fail('protected/invalid');
    }
  },
});
