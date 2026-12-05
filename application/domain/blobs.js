const ENTITY = 'opaque-blob';
const SCOPE = 'local:opaque-blobs:';
const BLOB = /^[0-9a-f]{64}$/;
const ACTIVE_LIMIT = 32;
const UPLOAD_MS = 120_000;
const VERIFY_BLOCK = 4 * 1024 * 1024;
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

const hashOf = (text) => node.crypto.hash('sha256', text);
const scopeOf = (text) => `${SCOPE}${hashOf(text)}`;
const keyOf = (scope, id) => {
  const hash = hashOf(`${scope}:${id}`);
  return `opaque-blob-${hash}`;
};
const namespaceOf = (scope) => `opaque-${scope.slice(SCOPE.length)}`;

const isScope = (scope) =>
  typeof scope === 'string' &&
  scope.startsWith(SCOPE) &&
  isId(scope.slice(SCOPE.length));

const matches = (record, scope, opaqueId) =>
  record?.entity === ENTITY &&
  record.scope === scope &&
  !record.deleted &&
  record.data?.opaqueId === opaqueId &&
  record.data.binary?.namespace === namespaceOf(scope);

const recordOf = async (scope, id) => {
  const record = await db.globalstorage.products.read(keyOf(scope, id), {
    entity: ENTITY,
    scope,
  });
  return matches(record, scope, id) ? record : null;
};

const sameReference = (left, right) =>
  left.namespace === right.namespace &&
  left.digest === right.digest &&
  left.size === right.size;

const checkQuota = (state, size) => {
  const { blobScopeCount, blobScopeBytes } = config.protected;
  if (state.count >= blobScopeCount || state.bytes + size > blobScopeBytes) {
    throw fail('protected/quota');
  }
};

const verifyOpaque = async (id, reference, read, signal) => {
  const { canonical } = domain.protected.library();
  const hash = node.crypto.createHash('sha256');
  hash.update(canonical.prefix('file-blob'));
  for (let offset = 0; offset < reference.size; offset += VERIFY_BLOCK) {
    signal.throwIfAborted();
    const size = Math.min(VERIFY_BLOCK, reference.size - offset);
    hash.update(await read(offset, size));
  }
  if (hash.digest('hex') !== id) throw fail('protected/record');
  return true;
};

const leaseOf = (client, found, mode) => {
  const { scope, principal } = found;
  const namespace = scopeOf(scope.text);
  const signal = domain.auth.permissionSignal(
    client,
    principal.sessionId,
    principal.currentHead,
  );
  const same = (next) =>
    next &&
    next.sessionId === principal.sessionId &&
    next.deviceId === principal.deviceId &&
    next.userId === principal.userId;
  const authenticate = () => {
    if (!config.protected.persist) throw fail('protected/storage-disabled');
    if (signal.aborted || !same(domain.auth.principal(client))) {
      throw fail('auth/required');
    }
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
  return { scope, namespace, check, signal };
};

({
  errors: {
    'auth/required': 'Authentication is required',
    'auth/denied': 'Permission denied',
    'auth/revoked': 'Device is revoked',
    'protected/storage-disabled': 'Private ciphertext storage is disabled',
    'protected/scope': 'Unsupported scope',
    'protected/forbidden': 'Scope belongs to another user',
    'protected/size': 'Request is too large',
    'protected/invalid': 'Invalid request',
    'protected/missing': 'Blob is not stored',
    'protected/record': 'Blob does not match its id',
    'protected/quota': 'Quota exceeded',
    'protected/rate': 'Too many requests',
  },

  usage: new Map(),
  tails: new Map(),
  queued: 0,
  grants: 0,

  async transfer(client, args) {
    const { mode, scope, id, reference, token } = args ?? {};
    const { permissions, products, storage } = db.globalstorage;
    const service = domain.blobs;
    if (mode === 'release') {
      try {
        const access = permissions.use(token, { client });
        const isOpaque = reference?.namespace?.startsWith('opaque-');
        if (
          !isOpaque ||
          (!access.permit('read', reference) &&
            !access.permit('write', reference))
        ) {
          return false;
        }
        return permissions.revoke(token);
      } catch {
        return false;
      }
    }
    if ((mode !== 'read' && mode !== 'write') || !isId(id)) {
      return fail('protected/invalid');
    }
    try {
      const lease = await service.authorize(client, scope, mode);
      if (isFailure(lease)) return lease;
      if (service.grants >= ACTIVE_LIMIT) return fail('protected/rate');
      const local = lease.namespace;
      const namespace = namespaceOf(local);
      const signal = AbortSignal.any([
        lease.signal,
        AbortSignal.timeout(UPLOAD_MS),
      ]);
      const registered = await recordOf(local, id);
      let ref;
      if (mode === 'read') {
        if (!registered) return fail('protected/missing');
        ref = registered.data.binary;
        const available = await storage.binary.has(ref);
        if (!available) return fail('protected/missing');
      } else {
        const { digest, size } = reference ?? {};
        if (!isId(digest) || !Number.isSafeInteger(size) || size < 1) {
          return fail('protected/invalid');
        }
        if (size > config.protected.blobBytes) return fail('protected/size');
        ref = { namespace, digest, size };
        if (registered) {
          if (!sameReference(registered.data.binary, ref)) {
            return fail('protected/record');
          }
          if (await storage.binary.has(ref)) return { status: 'duplicate' };
        } else {
          checkQuota(await service.stats(local), size);
        }
        const registeredScope = await domain.protected.registerScope(
          lease.scope,
        );
        if (isFailure(registeredScope)) return registeredScope;
      }
      const resource = async (right, candidate) => {
        if (right !== mode || !sameReference(candidate, ref)) return false;
        signal.throwIfAborted();
        await lease.check();
        const current = await recordOf(local, id);
        if (mode === 'read') return current?.revision === registered.revision;
        return !current || sameReference(current.data.binary, ref);
      };
      const rule = { namespace, ids: [ref.digest], [mode]: true, sync: true };
      const options = { signal, client, resource };
      if (mode === 'write') {
        options.verifyBinary = (candidate, read) =>
          verifyOpaque(id, candidate, read, signal);
        options.publishedBinary = (candidate) =>
          service.serial(local, async () => {
            const allowed = await resource('write', candidate);
            if (!allowed) {
              throw fail('protected/forbidden');
            }
            if (await recordOf(local, id)) return;
            const state = await service.stats(local);
            checkQuota(state, candidate.size);
            const fields = { opaqueId: id, binary: candidate };
            const revision = await products.set(
              ENTITY,
              local,
              keyOf(local, id),
              fields,
              {
                signal,
                sync: 'local',
              },
            );
            if (!revision) throw fail('protected/record');
            state.count++;
            state.bytes += candidate.size;
          });
      }
      signal.throwIfAborted();
      if (service.grants >= ACTIVE_LIMIT) return fail('protected/rate');
      const granted = permissions.grant([rule], options);
      const access = permissions.use(granted, { client });
      service.grants++;
      access.signal.addEventListener('abort', () => service.grants--, {
        once: true,
      });
      return { token: granted, reference: ref };
    } catch (error) {
      return isFailure(error) ? error : fail('protected/invalid');
    }
  },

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
      binary?.namespace === namespaceOf(scope) &&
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
      for await (const record of db.globalstorage.products.scan(
        ENTITY,
        scope,
      )) {
        if (!service.validRecord(record, record.data)) {
          throw fail('protected/invalid');
        }
        sum.count++;
        sum.bytes += record.data.binary.size;
      }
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
      const { binary } = db.globalstorage.storage;
      const presentOf = async (id) => {
        const record = await recordOf(lease.namespace, id);
        return record !== null && (await binary.has(record.data.binary));
      };
      await lease.check();
      const present = await Promise.all(ids.map(presentOf));
      await lease.check();
      return { ids: ids.filter((id, i) => present[i]) };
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
        const { storage } = db.globalstorage;
        const page = await storage.query({
          entity: ENTITY,
          scope: lease.namespace,
          limit: max,
          sort: 'opaqueId',
          where: { opaqueId: { gt: after } },
        });
        const ids = page.items.map((item) => item.data.opaqueId);
        await lease.check();
        const next = page.total > ids.length ? ids.at(-1) : null;
        return { ids, next, total: count, bytes };
      });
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
        const { storage } = db.globalstorage;
        const state = await service.stats(namespace);
        const known = [];
        for (const id of new Set(ids)) {
          const record = await recordOf(namespace, id);
          if (record) known.push(record);
        }
        let removed = 0;
        const candidates = new Map();
        try {
          for (const record of known) {
            const { recordId, revision, data } = record;
            await lease.check();
            const removedRecord = await storage.evict(recordId, {
              entity: ENTITY,
              scope: namespace,
              revision,
              signal: lease.signal,
            });
            if (!removedRecord) continue;
            const name = data.binary.namespace;
            const digests = candidates.get(name) ?? new Set();
            digests.add(data.binary.digest);
            candidates.set(name, digests);
            state.count--;
            state.bytes -= data.binary.size;
            removed++;
          }
          for (const [name, digests] of candidates) {
            await storage.collectBinary(name, {
              digests,
              signal: lease.signal,
            });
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
