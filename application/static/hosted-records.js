import { userFieldOf, violation } from './authorship-rules.js';
import { fail } from './canonical.js';
import { isFeedComment, validate } from './chat.js';
import {
  assign as stateOf,
  isDelta,
  materialize,
  Permissions,
} from './globalstorage.js';
import { scopeOf, HOSTED_ENTITIES } from './hosted-service.js';
import { isUserId } from './ids.js';
import { voteIdOf } from './voting.js';
import {
  PROFILE_PHOTO,
  isHostedPhoto,
  isProfilePhotoReference,
} from './hosted-profile-photo.js';

const CHANNELS = new Set(['chat', 'feed']);
const CHAT_ONLY = new Set(['call', 'recording']);
const ATTACHED = new Set(['file', 'vote', 'reaction']);
const ENTITIES = new Set(HOSTED_ENTITIES);
const AUTHOR_SCOPE = 'local:author';
const MAX_TARGETS = 128;
const MAX_PAGE = 100;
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

const projection = ({ id, entity, data, revision }) => ({
  id,
  entity,
  revision,
  value: data,
});

const validReference = (record, data) =>
  record.entity !== PROFILE_PHOTO || isProfilePhotoReference(record, data);

const ownerOf = (identity) =>
  typeof identity === 'string' ? identity : identity?.userId;

const createHostedRecords = (options) => {
  const { replica, lease, account, client, mayWrite, mayRead, create } =
    options;
  let queue = Promise.resolve();
  let pending = 0;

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

  const canView = async (record, userId) => {
    if (
      !userId ||
      !record ||
      record.deleted ||
      !contentAllowed(record, record.data)
    ) {
      return false;
    }
    if (record.entity === 'author') return record.id === userId;
    const allowed = await (mayRead?.(record.scope) ?? eligible(record.scope));
    if (!allowed) return false;
    return validReference(record, record.data);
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
    const filters =
      after === null ? [] : [{ field: 'id', op: 'gt', value: after }];
    const result = await replica.query({ entity, limit, filters }, (record) =>
      canView(record, userId),
    );
    await checkUser(userId);
    return {
      items: result.records.map(projection),
      next: result.nextOffset === null ? null : result.records.at(-1).id,
    };
  };

  const read = async ({ targets } = {}) => {
    if (
      !Array.isArray(targets) ||
      targets.length > MAX_TARGETS ||
      !targets.every(isId)
    ) {
      fail('hosting/query');
    }
    const userId = await currentUser();
    const items = [];
    if (userId) {
      for (const id of new Set(targets)) {
        const record = await replica.read(id);
        if (await canView(record, userId)) items.push(projection(record));
      }
    }
    await checkUser(userId);
    return { items };
  };

  const writeScope = async (entity, id, data) => {
    if (entity === 'author') return AUTHOR_SCOPE;
    if (CHANNELS.has(entity)) return scopeOf(entity, id);
    const container = entity === 'post' ? data.feed : data.chat;
    if (!isId(container)) fail('hosting/resource');
    const resource = await replica.read(container);
    if (!resource || resource.deleted || !CHANNELS.has(resource.entity)) {
      fail('hosting/unavailable');
    }
    if (scopeOf(resource.entity, container) !== resource.scope) {
      fail('hosting/resource');
    }
    return resource.scope;
  };

  const createChannel = async (entity, id, data, userId) => {
    const scope = scopeOf(entity, id);
    if (!scope || !create) fail('hosting/unavailable');
    const { name, icon, description, created } = data;
    await checkUser(userId);
    const reply = await create(scope, { name, icon, description, created });
    await checkUser(userId);
    const { wire } = reply ?? {};
    if (
      reply?.scope !== scope ||
      wire?.id !== id ||
      wire.entity !== entity ||
      wire.scope !== scope ||
      wire.strategy !== 'mutable' ||
      wire.deleted !== false ||
      !isDelta(wire.state)
    ) {
      fail('hosting/response');
    }
    const source = { entity, target: id, data: wire.state };
    const value = materialize(wire.state);
    if (
      !validate(source) ||
      !contentAllowed(wire, value) ||
      value.owner !== userId ||
      value.created !== created
    ) {
      fail('hosting/response');
    }
    const { signal, scopes } = lease();
    signal.throwIfAborted();
    if (!scopes.has(scope)) fail('hosting/unavailable');
    await replica.receive([wire], {
      origin: 'hosting-create',
      signal,
      permissions: new Permissions(
        [
          {
            scopes: [scope],
            entities: [entity],
            ids: [id],
            operations: ['write', 'sync'],
          },
        ],
        signal,
      ),
      authorize(record, previous) {
        const known = previous ? materialize(previous.state) : null;
        const identity = record.id === id && record.revision === wire.revision;
        const accept =
          identity &&
          (!known || (known.owner === userId && known.created === created));
        return { accept, sync: true };
      },
      confirm: () => checkUser(userId),
    });
    await checkUser(userId);
    const saved = await replica.read(id);
    if (!saved || saved.deleted) fail('hosting/unavailable');
    return projection(saved);
  };

  const change = async ({ entity, target, fields }) => {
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
    const previous = await replica.read(target);
    if (previous && (previous.deleted || previous.entity !== entity)) {
      fail('hosting/resource');
    }
    const data = { ...previous?.data, ...fields };
    const delta = {
      entity,
      target,
      data: stateOf(data, VALIDATION_STAMP),
    };
    if (!validate(delta) || violation({ record: previous?.data, delta })) {
      fail('hosting/mutation');
    }
    const field = userFieldOf(entity);
    if (entity === 'author' ? target !== userId : data[field] !== userId) {
      fail('hosting/author');
    }
    if (CHANNELS.has(entity)) {
      if (!previous) return createChannel(entity, target, data, userId);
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
    const scope = await writeScope(entity, target, data);
    const record = { id: target, entity, scope };
    const bound = await validReference(record, data);
    if (
      !contentAllowed(record, data) ||
      !bound ||
      (previous && previous.scope !== scope)
    ) {
      fail('hosting/resource');
    }
    const sync = entity !== 'author';
    const { version } = lease();
    if (sync) {
      const allowed = await eligible(scope);
      if (!allowed) fail('hosting/unavailable');
    }
    await checkUser(userId);
    const [saved] = await replica.mutate(
      [
        {
          op: 'assign',
          id: target,
          entity,
          fields,
          scope,
          sync,
          expectedRevision: previous?.revision ?? null,
        },
      ],
      {
        confirm: async () => {
          await checkUser(userId);
          if (sync && lease().version !== version) fail('hosting/changed');
        },
      },
    );
    return saved ? projection(saved) : null;
  };

  const assign = (args = {}) => {
    if (pending >= MAX_PENDING) fail('hosting/busy');
    pending++;
    const result = queue.then(() => change(args)).finally(() => pending--);
    queue = result.catch(() => {});
    return result;
  };

  const access = async () => {
    const upstream = typeof client === 'function' ? client() : client;
    if (!upstream?.active) return null;
    const userId = await currentUser();
    if (!userId) return null;
    const { scopes, writable, version, signal } = lease();
    if (signal.aborted) return null;
    const scoped = (record, data) =>
      scopes.has(record.scope) && contentAllowed(record, data);
    return {
      version,
      outbound: {
        signal,
        permissions: new Permissions(
          [{ scopes: [...writable], operations: ['read', 'sync'] }],
          signal,
        ),
        authorize(record) {
          const data = materialize(record.state);
          return (
            writable.has(record.scope) &&
            scoped(record, data) &&
            data[userFieldOf(record.entity)] === userId &&
            validReference(record, data)
          );
        },
      },
      inbound: {
        signal,
        permissions: new Permissions(
          [{ scopes: [...scopes], operations: ['write', 'delete', 'sync'] }],
          signal,
        ),
        async authorize(record, previous) {
          const data = materialize(record.state);
          const delta = {
            entity: record.entity,
            target: record.id,
            data: record.state,
          };
          const known = previous ? materialize(previous.state) : null;
          const valid =
            scoped(record, data) &&
            validate(delta) &&
            violation({ record: known, delta }) === '';
          let accept = false;
          if (valid) accept = await validReference(record, data);
          return { accept, sync: true };
        },
      },
    };
  };

  return { query, read, assign, access, visible };
};

export { createHostedRecords, visible };
