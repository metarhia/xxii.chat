import { userFieldOf, violation } from './authorship-rules.js';
import { fail } from './canonical.js';
import { isFeedComment, validateValue } from './chat.js';
import { assign as stateOf, Permissions } from './globalstorage.js';
import { scopeOf, HOSTED_ENTITIES } from './hosted-service.js';
import { isUserId } from './ids.js';
import { voteIdOf } from './voting.js';
import {
  PROFILE_PHOTO,
  isHostedPhoto,
  isProfilePhotoReference,
} from './hosted-profile-photo.js';
import { hostedRules, validHostedPhoto } from './hosted-sync.js';
import { binaryNamespace } from './binary-io.js';
import {
  findProductRecord,
  productData,
  productId,
  productRecord,
} from './storage-schema.js';
import { queueLock } from './queue-lock.js';

const CHANNELS = new Set(['chat', 'feed']);
const CHAT_ONLY = new Set(['call', 'recording']);
const ATTACHED = new Set(['file', 'vote', 'reaction']);
const ENTITIES = new Set(HOSTED_ENTITIES);
const AUTHOR_SCOPE = 'local:author';
const MAX_TARGETS = 128;
const MAX_PAGE = 100;
const QUERY_PAGE = 128;
const MAX_QUERY_PAGES = 80;
const MAX_PENDING = 128;
const VALIDATION_STAMP = { time: 0, replica: 'hosted-validation' };

const isId = (id) =>
  typeof id === 'string' && id.length > 0 && id.length <= 128;

const resourceOf = (scope) => {
  const [, entity, id] = scope.split(':');
  return scopeOf(entity, id) === scope ? { entity, id } : null;
};

const visible = ({ id, entity, scope }) => {
  if (!ENTITIES.has(entity) || typeof scope !== 'string') return false;
  if (entity === 'author') return scope === AUTHOR_SCOPE && isUserId(id);
  if (!isId(id) || id.includes(':')) return false;
  const resource = resourceOf(scope);
  if (!resource) return false;
  if (CHANNELS.has(entity)) {
    return id === resource.id && entity === resource.entity;
  }
  if (entity === 'post') return resource.entity === 'feed';
  if (entity === 'message' || entity === PROFILE_PHOTO) return true;
  if (CHAT_ONLY.has(entity)) return resource.entity === 'chat';
  return ATTACHED.has(entity);
};

const isTarget = (target) =>
  isId(target) ||
  (target !== null && typeof target === 'object' && visible(target));

const contentAllowed = (record, data) => {
  if (!visible(record)) return false;
  const { entity, scope } = record;
  if (entity === 'author') return true;
  if (entity === PROFILE_PHOTO) return isHostedPhoto(record, data);
  const { id, entity: containerEntity } = resourceOf(scope);
  if (CHANNELS.has(entity)) {
    const { visibility = 'public', joinPolicy = 'open' } = data;
    return (
      joinPolicy === 'open' &&
      (visibility === 'public' || visibility === 'unlisted') &&
      typeof data.name === 'string' &&
      data.name.length > 0
    );
  }
  if (
    entity === 'file' &&
    (data.fileId !== undefined || data.length !== undefined)
  ) {
    return false;
  }
  const comment = entity === 'message' && containerEntity === 'feed';
  if (comment && !isFeedComment(data)) return false;
  const container = entity === 'post' ? data.feed : data.chat;
  return container === id && (!ATTACHED.has(entity) || isId(data.message));
};

const projection = ({ id, entity, scope, data, revision }) => ({
  id,
  entity,
  scope,
  revision,
  value: data,
});

const validReference = (record, data) =>
  record.entity !== PROFILE_PHOTO || isProfilePhotoReference(record, data);

const validateHostedSyncRecord = async (meta, current, previous) => {
  const record = productRecord({ ...meta, data: current });
  if (!record || meta.strategy !== 'mutable' || meta.deleted) return false;
  const { id, entity, scope, data } = record;
  const known = productRecord({ ...meta, data: previous });
  if (previous && !known) return false;
  const expected = productId(entity, scope, id);
  if (
    expected !== meta.id ||
    !contentAllowed(record, data) ||
    !validateValue(entity, id, data)
  ) {
    return false;
  }
  const delta = { entity, target: id, data: stateOf(data, VALIDATION_STAMP) };
  if (violation({ record: known?.data, delta })) return false;
  if (known && CHANNELS.has(entity) && known.data.created !== data.created) {
    return false;
  }
  return entity !== PROFILE_PHOTO || validHostedPhoto(record, data);
};

const ownerOf = (identity) =>
  typeof identity === 'string' ? identity : identity?.userId;

const createHostedRecords = (options) => {
  const {
    storage,
    lease,
    account,
    client,
    mayWrite,
    mayRead,
    readAccess,
    create,
  } = options;
  const queue = queueLock({
    limit: MAX_PENDING,
    busy: () => fail('hosting/busy'),
  });
  let syncGrant = null;

  const currentUser = async () => {
    const userId = ownerOf(await account());
    return isUserId(userId) ? userId : null;
  };

  const checkUser = async (userId) => {
    const current = await currentUser();
    if (userId !== current) fail('hosting/changed');
  };

  const selected = (scope) => {
    const current = lease();
    return !current.signal.aborted && current.scopes.has(scope);
  };

  const eligible = (scope) => mayWrite?.(scope) ?? selected(scope);

  const canView = async (record, userId, scopes) => {
    if (
      !userId ||
      !record ||
      record.deleted ||
      !contentAllowed(record, record.data)
    ) {
      return false;
    }
    if (record.entity === 'author') return record.id === userId;
    const { scope } = record;
    const allowed = scopes
      ? scopes.has(scope)
      : await (mayRead?.(scope) ?? eligible(scope));
    if (!allowed) return false;
    return validReference(record, record.data);
  };

  const snapshot = (userId) => {
    if (readAccess) return readAccess(userId);
    const { scopes, signal } = lease();
    return signal.aborted ? { scopes: new Set() } : { scopes, signal };
  };

  const readWithin = async (userId, read) => {
    const session = account.signal();
    for (let attempt = 0; ; attempt++) {
      try {
        const { scopes, signal } = await snapshot(userId);
        const result = await read(scopes, signal);
        await checkUser(userId);
        session.throwIfAborted();
        signal?.throwIfAborted();
        return result;
      } catch (error) {
        if (attempt > 0 || error?.name !== 'AbortError' || session.aborted) {
          throw error;
        }
      }
    }
  };

  const queryRows = async (entity, after, limit, userId, scopes, signal) => {
    const items = [];
    let scope;
    if (entity === 'author') {
      scope = AUTHOR_SCOPE;
    } else if (scopes.size === 1) {
      [scope] = scopes;
    }
    const request = { entity, scope, sort: 'externalId' };
    const size = Math.min(QUERY_PAGE, limit + 1);
    let cursor = after ?? '';
    for (let page = 0; page < MAX_QUERY_PAGES; page++) {
      signal?.throwIfAborted();
      const result = await storage.query({
        ...request,
        where: { externalId: { gt: cursor } },
        limit: size + 1,
      });
      const complete = result.items.length <= size;
      if (result.truncated) fail('hosting/query-incomplete');
      const rows = result.items.map(productRecord);
      if (!complete) {
        const next = rows.pop().id;
        cursor = rows.at(-1).id;
        if (cursor === next) {
          const boundary = await storage.query({
            ...request,
            where: { externalId: cursor },
            limit: QUERY_PAGE,
          });
          if (boundary.truncated || boundary.total > QUERY_PAGE) {
            fail('hosting/query-incomplete');
          }
          while (rows.at(-1)?.id === cursor) rows.pop();
          rows.push(...boundary.items.map(productRecord));
        }
      }
      for (const row of rows) {
        const allowed = await canView(row, userId, scopes);
        if (!allowed) continue;
        items.push(projection(row));
        if (items.length > limit) {
          items.pop();
          return { items, next: items.at(-1).id };
        }
      }
      if (complete) return { items, next: null };
    }
    return fail('hosting/query-incomplete');
  };

  const query = async ({ entity, after = null, limit = 64 } = {}) => {
    if (
      !ENTITIES.has(entity) ||
      (after !== null && !isId(after)) ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > MAX_PAGE
    ) {
      fail('hosting/query');
    }
    const userId = await currentUser();
    if (!userId) return { items: [], next: null };
    return readWithin(userId, (scopes, signal) => {
      if (entity !== 'author' && !scopes.size) return { items: [], next: null };
      return queryRows(entity, after, limit, userId, scopes, signal);
    });
  };

  const read = async ({ targets } = {}) => {
    if (
      !Array.isArray(targets) ||
      targets.length > MAX_TARGETS ||
      !targets.every(isTarget)
    ) {
      fail('hosting/query');
    }
    const userId = await currentUser();
    if (!userId) return { items: [] };
    return readWithin(userId, async (scopes, signal) => {
      const items = [];
      const seen = new Set();
      for (const target of targets) {
        signal?.throwIfAborted();
        const descriptor = typeof target === 'string' ? { id: target } : target;
        const { id, entity, scope } = descriptor;
        const key = JSON.stringify([id, entity, scope]);
        if (seen.has(key)) continue;
        seen.add(key);
        const record = await findProductRecord(storage, id, {
          entity,
          scope,
          entities: HOSTED_ENTITIES,
          permit: (item) => canView(item, userId, scopes),
        });
        if (record) items.push(projection(record));
      }
      return { items };
    });
  };

  const writeScope = async (entity, id, data, hint) => {
    if (entity === 'author') return AUTHOR_SCOPE;
    if (CHANNELS.has(entity)) return scopeOf(entity, id);
    const container = entity === 'post' ? data.feed : data.chat;
    if (!isId(container)) fail('hosting/resource');
    const known = hint ? resourceOf(hint) : null;
    if (known && known.id !== container) fail('hosting/resource');
    let kinds = [...CHANNELS];
    if (known) {
      kinds = [known.entity];
    } else if (entity === 'post') {
      kinds = ['feed'];
    } else if (CHAT_ONLY.has(entity)) {
      kinds = ['chat'];
    }
    const channels = await Promise.all(
      kinds.map((entity) => {
        const scope = scopeOf(entity, container);
        if (!scope) return null;
        return findProductRecord(storage, container, { entity, scope });
      }),
    );
    const available = channels.filter(Boolean);
    if (!available.length) fail('hosting/unavailable');
    if (available.length !== 1) fail('hosting/resource');
    return available[0].scope;
  };

  const createChannel = async (entity, id, data, userId, accountSignal) => {
    const scope = scopeOf(entity, id);
    if (!scope || !create) fail('hosting/unavailable');
    const { name, icon, description, created } = data;
    await checkUser(userId);
    accountSignal.throwIfAborted();
    const reply = await create(scope, { name, icon, description, created });
    await checkUser(userId);
    accountSignal.throwIfAborted();
    const value = reply?.record?.value;
    if (
      reply?.scope !== scope ||
      reply.record?.id !== id ||
      reply.record?.entity !== entity ||
      !validateValue(entity, id, value)
    ) {
      fail('hosting/response');
    }
    if (
      !contentAllowed({ id, entity, scope }, value) ||
      value.owner !== userId ||
      value.created !== created
    ) {
      fail('hosting/response');
    }
    const selection = lease();
    const { scopes } = selection;
    const signal = AbortSignal.any([accountSignal, selection.signal]);
    signal.throwIfAborted();
    if (!scopes.has(scope)) fail('hosting/unavailable');
    await checkUser(userId);
    const recordId = productId(entity, scope, id);
    const existing = await storage.readRecord(recordId);
    if (!existing) {
      const options = {
        id: recordId,
        entity,
        scope,
        signal,
        origin: 'hosting-create',
      };
      await storage
        .insert(productData(entity, id, value), options)
        .catch((error) => {
          if (error.code !== 'EEXIST') throw error;
        });
    }
    const saved = await findProductRecord(storage, id, { entity, scope });
    await checkUser(userId);
    signal.throwIfAborted();
    if (
      !saved ||
      saved.data.owner !== userId ||
      saved.data.created !== created
    ) {
      fail('hosting/unavailable');
    }
    return projection(saved);
  };

  const change = async (
    { entity, target, scope: hint, fields },
    accountSignal,
  ) => {
    accountSignal.throwIfAborted();
    if (
      !ENTITIES.has(entity) ||
      !isId(target) ||
      !fields ||
      typeof fields !== 'object' ||
      Array.isArray(fields) ||
      Object.keys(fields).length === 0
    ) {
      fail('hosting/mutation');
    }
    const userId = await currentUser();
    if (!userId) fail('auth/required');
    let readScope = hint;
    if (entity === 'author') {
      readScope = AUTHOR_SCOPE;
    } else if (CHANNELS.has(entity)) {
      readScope = scopeOf(entity, target);
    } else if (
      readScope !== undefined &&
      (typeof readScope !== 'string' ||
        !visible({ id: target, entity, scope: readScope }))
    ) {
      fail('hosting/resource');
    }
    const previous = await findProductRecord(storage, target, {
      entity,
      scope: readScope,
      permit: visible,
    });
    const data = { ...previous?.data, ...fields };
    const delta = {
      entity,
      target,
      data: stateOf(data, VALIDATION_STAMP),
    };
    if (
      !validateValue(entity, target, data) ||
      violation({ record: previous?.data, delta })
    ) {
      fail('hosting/mutation');
    }
    const field = userFieldOf(entity);
    if (entity === 'author' ? target !== userId : data[field] !== userId) {
      fail('hosting/author');
    }
    if (CHANNELS.has(entity)) {
      if (!previous) {
        return createChannel(entity, target, data, userId, accountSignal);
      }
      if (previous.data.created !== data.created) fail('hosting/mutation');
    }
    if (entity === 'reaction') {
      const id = `${data.message}/${userId}/${data.reaction}`;
      if (id !== target) fail('hosting/mutation');
    }
    if (entity === 'vote') {
      const id = await voteIdOf(data.message, userId, data);
      if (id !== target) fail('hosting/mutation');
    }
    const scope = await writeScope(entity, target, data, readScope);
    const record = { id: target, entity, scope };
    const bound = await validReference(record, data);
    if (
      !contentAllowed(record, data) ||
      !bound ||
      (readScope && readScope !== scope) ||
      (previous && previous.scope !== scope)
    ) {
      fail('hosting/resource');
    }
    const sync = entity !== 'author';
    let signal = accountSignal;
    if (sync) {
      const selection = lease({ forWrite: true });
      signal = AbortSignal.any([accountSignal, selection.signal]);
      const allowed = await eligible(scope);
      if (!allowed) fail('hosting/unavailable');
    }
    await checkUser(userId);
    signal.throwIfAborted();
    const id = productId(entity, scope, target);
    const options = {
      entity,
      scope,
      sync: sync ? 'snapshot' : 'local',
      signal,
      revision: previous?.revision,
    };
    try {
      const revision = previous
        ? await storage.update(id, fields, options)
        : await storage.insert(productData(entity, target, data), {
            ...options,
            id,
          });
      if (revision === false) return false;
    } catch (error) {
      if (error.code === 'EEXIST') return false;
      throw error;
    }
    const saved = await findProductRecord(storage, target, { entity, scope });
    await checkUser(userId);
    signal.throwIfAborted();
    return saved ? projection(saved) : null;
  };

  const assign = (args = {}) => {
    const signal = account.signal();
    return queue(async () => {
      let item = await change(args, signal);
      if (item === false) item = await change(args, signal);
      if (item === false) fail('hosting/changed');
      return item;
    });
  };

  const access = async () => {
    const current = () => (typeof client === 'function' ? client() : client);
    const upstream = current();
    if (!upstream?.active) return null;
    const userId = await currentUser();
    if (!userId || current() !== upstream || !upstream.active) return null;
    const { scopes, writable, signal } = lease();
    if (signal.aborted) return null;
    if (syncGrant?.signal === signal && syncGrant.userId === userId) {
      return syncGrant;
    }
    const namespace = await binaryNamespace(`local:attachments:${userId}`);
    const names = [...scopes].flatMap((scope) => [
      scope,
      `profile-photo:${scope}`,
    ]);
    const resources = await Promise.all(names.map(binaryNamespace));
    signal.throwIfAborted();
    syncGrant = {
      userId,
      signal,
      permissions: Permissions.local(
        [
          ...hostedRules(writable, ['read'], { userId }),
          ...hostedRules(scopes, ['write', 'delete']),
          { namespace, read: true, write: true },
          ...resources.map((namespace) => ({
            namespace,
            read: true,
            write: true,
          })),
        ],
        { signal, validate: validateHostedSyncRecord },
      ),
    };
    return syncGrant;
  };

  return {
    query,
    read,
    assign,
    access,
    visible,
    canView: async (row) => canView(row, await currentUser()),
  };
};

export { createHostedRecords, validateHostedSyncRecord, visible };
