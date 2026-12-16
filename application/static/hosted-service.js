import { fail, utf8 } from './canonical.js';
import { sha256Hex } from './hash.js';
import { isDeviceId, isUserId } from './ids.js';
import { findProductRecord, productData, productId } from './storage-schema.js';
import { queueLock } from './queue-lock.js';
import { forEachPage } from './query-pages.js';

const ROOM_ID = /^[a-z0-9-]{1,64}$/;
const MAX_SELECTED = 256;
const PAGE = 32;
const MAX_PAGE = 64;
const REPLAY_BATCH = 8;
const ENTITY = 'hosted-selection';
const ACCESS = 'hosted-access';
const HOSTED_ENTITIES = Object.freeze([
  'chat',
  'feed',
  'author',
  'profile-photo',
  'message',
  'post',
  'call',
  'recording',
  'file',
  'vote',
  'reaction',
]);

const scopeOf = (entity, id) =>
  (entity === 'chat' || entity === 'feed') &&
  typeof id === 'string' &&
  ROOM_ID.test(id)
    ? `hosted:${entity}:${id}`
    : '';

const resourceOf = (scope) => {
  if (typeof scope !== 'string') return null;
  const [, entity, id] = scope.split(':', 3);
  return scopeOf(entity, id) === scope ? { scope, entity, id } : null;
};

const validOwner = (owner) =>
  isUserId(owner?.userId) && isDeviceId(owner?.deviceId);

const validNode = (node) =>
  typeof node === 'string' && node.length > 0 && node.length <= 256;

const sameOwner = (left, right) =>
  left?.userId === right?.userId && left?.deviceId === right?.deviceId;

const codeOf = (error) =>
  typeof error?.code === 'string' ? error.code : error?.message;

const idOf = (userId) => `${ENTITY}:${userId}`;

const controlScope = (userId) => `local:${idOf(userId)}`;

const permitScope = (userId) => `local:${ACCESS}:${userId}`;

const permitId = async (userId, scope) =>
  `${ACCESS}:${await sha256Hex(utf8(`${userId}\0${scope}`))}`;

const allowedScopes = async (userId, scope, items, scopes) => {
  for (const { id, data } of items) {
    const target = resourceOf(data.scope);
    if (!target) continue;
    const expected = await permitId(userId, target.scope);
    if (id === productId(ACCESS, scope, expected)) scopes.add(target.scope);
  }
};

const savedScopes = async (storage, userId) => {
  const record = await findProductRecord(storage, idOf(userId), {
    entity: ENTITY,
    scope: controlScope(userId),
  });
  if (record === null) return new Map();
  const preferences = record.data?.preferences;
  if (
    record.entity !== ENTITY ||
    record.scope !== controlScope(userId) ||
    !Array.isArray(preferences) ||
    preferences.length > MAX_SELECTED ||
    preferences.some(
      (entry) =>
        !Array.isArray(entry) ||
        entry.length !== 2 ||
        resourceOf(entry[0]) === null ||
        (entry[1] !== null && !validNode(entry[1])),
    )
  ) {
    fail('hosting/preferences');
  }
  const saved = new Map(preferences);
  if (saved.size !== preferences.length) fail('hosting/preferences');
  return saved;
};

const parsePage = (page, entity, limit) => {
  if (
    !Array.isArray(page?.resources) ||
    page.resources.length > limit ||
    (page.cursor !== null &&
      (typeof page.cursor !== 'string' || !ROOM_ID.test(page.cursor)))
  ) {
    fail('hosting/response');
  }
  const scopes = new Set();
  return page.resources.map((record) => {
    const { id, scope, name, description, icon } = record ?? {};
    if (
      record?.entity !== entity ||
      scopeOf(entity, id) !== scope ||
      scopes.has(scope) ||
      typeof name !== 'string' ||
      name.length > 4096 ||
      typeof description !== 'string' ||
      description.length > 4096 ||
      typeof icon !== 'string' ||
      icon.length > 64
    ) {
      fail('hosting/response');
    }
    scopes.add(scope);
    return { id, scope, entity, name, description, icon };
  });
};

const createHosting = (options) => {
  const { storage, proxy, account, connection } = options;
  const { node = () => null, allowOffline = () => false } = options;
  const { beforeDeselect, onChange = () => {}, report = () => {} } = options;
  const { prepare = null } = options;
  let active = null;
  let offlineWrites = new AbortController();
  let generation = 0;
  const serial = queueLock({ limit: 16, busy: () => fail('hosting/busy') });

  const linkOf = (owner) => {
    const link = connection();
    if (!validOwner(owner) || !sameOwner(owner, link)) return null;
    if (
      !link?.client ||
      typeof link.sessionId !== 'string' ||
      !link.sessionId ||
      link.sessionId.length > 128
    ) {
      return null;
    }
    const selected = node();
    if (link.node && validNode(selected) && link.node !== selected) return null;
    const nodeId = link.node ?? selected;
    return { ...link, node: validNode(nodeId) ? nodeId : null };
  };

  const sameLink = (left, right) =>
    left?.client === right?.client &&
    left?.sessionId === right?.sessionId &&
    left?.node === right?.node &&
    sameOwner(left, right);

  const selectedNow = (context) =>
    active === context && sameLink(linkOf(context.link), context.link);

  const checkLink = (context) => {
    if (!selectedNow(context)) fail('hosting/changed');
  };

  const retireOfflineWrites = () => {
    offlineWrites.abort();
    offlineWrites = new AbortController();
  };

  const notify = () => {
    retireOfflineWrites();
    generation++;
    proxy.broadcast('hosted/changed', {});
    Promise.resolve().then(onChange).catch(report);
  };

  const invalidate = () => {
    if (!active) {
      retireOfflineWrites();
      return;
    }
    active.controller.abort();
    active = null;
    notify();
  };

  const lease = ({ forWrite = false } = {}) => {
    const context = active;
    const isCurrent = context && selectedNow(context);
    const controller = isCurrent ? context.controller : offlineWrites;
    const available = isCurrent || (forWrite && connection() === null);
    return {
      version: `hosting-${generation}`,
      signal: available ? controller.signal : AbortSignal.abort(),
      scopes: new Set(isCurrent ? context.selected : []),
      writable: new Set(isCurrent ? context.writable : []),
    };
  };

  const updateLease = (context) => {
    context.controller.abort();
    context.controller = new AbortController();
    notify();
  };

  const readOpen = async () => {
    const owner = await account();
    if (!validOwner(owner)) return { owner: null, saved: new Map() };
    const saved = await savedScopes(storage, owner.userId);
    if (!sameOwner(owner, await account())) fail('hosting/changed');
    return { owner, saved };
  };

  const open = async () => {
    let snapshot = await readOpen();
    if (snapshot.owner && !linkOf(snapshot.owner) && prepare) {
      await prepare();
      snapshot = await readOpen();
    }
    const { owner, saved } = snapshot;
    return { owner, link: owner ? linkOf(owner) : null, saved };
  };

  const grantOf = async ({ userId }, scope) => {
    const record = await findProductRecord(
      storage,
      await permitId(userId, scope),
      {
        entity: ACCESS,
        scope: permitScope(userId),
      },
    );
    if (
      record?.entity !== ACCESS ||
      record.scope !== permitScope(userId) ||
      record.data?.scope !== scope
    ) {
      return null;
    }
    return record.data;
  };

  const mayWrite = async (scope) => {
    if (resourceOf(scope) === null) return false;
    const { owner, link, saved } = await open();
    if (!owner || !saved.has(scope)) return false;
    if (link) {
      return Boolean(
        active && selectedNow(active) && active.writable.has(scope),
      );
    }
    const selected = node();
    if (!validNode(selected) || saved.get(scope) !== selected) return false;
    const grant = await grantOf(owner, scope);
    return (
      grant?.writable === true &&
      grant.node === selected &&
      Boolean(await allowOffline(owner)) &&
      sameOwner(owner, await account()) &&
      node() === selected &&
      connection() === null
    );
  };

  const mayRead = async (scope) => {
    if (resourceOf(scope) === null) return false;
    const owner = await account();
    if (!validOwner(owner)) return false;
    const grant = await grantOf(owner, scope);
    return grant?.allowed === true && sameOwner(owner, await account());
  };

  const readAccess = async (userId) => {
    const { signal } = offlineWrites;
    const owner = await account();
    if (!validOwner(owner) || owner.userId !== userId) fail('hosting/changed');
    const scope = permitScope(userId);
    const scopes = new Set();
    const where = { allowed: true };
    const query = { entity: ACCESS, scope, where, limit: PAGE };
    await forEachPage(storage, query, { signal }, (items) =>
      allowedScopes(userId, scope, items, scopes),
    );
    if (!sameOwner(owner, await account())) fail('hosting/changed');
    signal.throwIfAborted();
    return { scopes, signal };
  };

  const keyOf = (owner, link) =>
    owner ? `${owner.userId}:${owner.deviceId}:${link?.sessionId ?? ''}` : '';

  const needView = ({ expected }, owner, link) => {
    if (expected !== keyOf(owner, link)) fail('hosting/changed');
  };

  const upstream = async (context) => {
    checkLink(context);
    const { client } = context.link;
    if (!client.api.hosting?.catalogue) await client.load('hosting');
    checkLink(context);
    const unit = client.api.hosting;
    if (!unit?.catalogue || !unit?.select) fail('hosting/unsupported');
    return unit;
  };

  const sendSelection = async (unit, scope, selected) => {
    const reply = await unit.select({ scope, selected });
    if (reply?.scope !== scope || reply.selected !== selected) {
      fail('hosting/response');
    }
    return selected && reply.writable === true;
  };

  const viewOf = ({ owner, link, saved }) => {
    const context = active && sameLink(active.link, link) ? active : null;
    const statusOf = (scope) => {
      if (context?.selected.has(scope)) return 'selected';
      if (context?.unavailable.has(scope)) return 'unavailable';
      return 'pending';
    };
    let connection = 'auth';
    if (link) connection = 'ready';
    else if (owner) connection = 'offline';
    return {
      key: keyOf(owner, link),
      connection,
      resources: Array.from(saved.keys(), (scope) => ({
        ...resourceOf(scope),
        state: statusOf(scope),
        writable: context?.writable.has(scope) === true,
      })),
    };
  };

  const save = async (userId, preferences, changes = []) => {
    const externalId = idOf(userId);
    const scope = controlScope(userId);
    const update = {
      op: 'set',
      id: productId(ENTITY, scope, externalId),
      data: productData(ENTITY, externalId, {
        preferences: [...preferences].sort(),
      }),
      options: { entity: ENTITY, scope, sync: 'local' },
    };
    const permits = await Promise.all(
      changes.map(async ({ scope, allowed, writable, node }) => {
        const externalId = await permitId(userId, scope);
        const ownScope = permitScope(userId);
        return {
          op: 'set',
          id: productId(ACCESS, ownScope, externalId),
          data: productData(ACCESS, externalId, {
            scope,
            allowed,
            writable,
            node,
          }),
          options: { entity: ACCESS, scope: ownScope, sync: 'local' },
        };
      }),
    );
    try {
      await storage.mutate([update, ...permits]);
    } finally {
      if (permits.length) retireOfflineWrites();
    }
  };

  const recheck = async ({ owner, link, saved }, force = false) => {
    if (link === null) return null;
    if (!active || !sameLink(active.link, link)) {
      active?.controller.abort();
      retireOfflineWrites();
      active = {
        link,
        controller: new AbortController(),
        selected: new Set(),
        writable: new Set(),
        unavailable: new Set(),
        restored: false,
      };
    }
    const context = active;
    if (context.restored && !force) return context;
    const unit = await upstream(context);
    const choices = [...saved.keys()];
    const selected = new Set();
    const writable = new Set();
    const unavailable = new Set();
    for (let offset = 0; offset < choices.length; offset += REPLAY_BATCH) {
      checkLink(context);
      const batch = choices.slice(offset, offset + REPLAY_BATCH);
      const results = await Promise.allSettled(
        batch.map((scope) => sendSelection(unit, scope, true)),
      );
      for (const [index, result] of results.entries()) {
        const scope = batch[index];
        if (result.status === 'fulfilled') {
          selected.add(scope);
          if (result.value) writable.add(scope);
        } else {
          const error = result.reason;
          if (codeOf(error) === 'hosting/unavailable') unavailable.add(scope);
          else report(error);
        }
      }
      checkLink(context);
      const changes = [];
      for (const scope of batch) {
        const previous = saved.get(scope);
        const allowed = selected.has(scope);
        const refused = unavailable.has(scope) && previous === link.node;
        if (!allowed && !refused) continue;
        const next = allowed ? link.node : null;
        const writes = writable.has(scope);
        const grant = await grantOf(owner, scope);
        if (
          next === previous &&
          grant?.allowed === allowed &&
          grant?.writable === writes &&
          grant?.node === next
        ) {
          continue;
        }
        saved.set(scope, next);
        changes.push({ scope, allowed, writable: writes, node: next });
      }
      if (changes.length) {
        await save(owner.userId, saved, changes);
        checkLink(context);
      }
    }
    const same =
      selected.size === context.selected.size &&
      [...selected].every((scope) => context.selected.has(scope)) &&
      writable.size === context.writable.size &&
      [...writable].every((scope) => context.writable.has(scope));
    const isNew = !context.restored;
    context.restored = true;
    context.selected = selected;
    context.writable = writable;
    context.unavailable = unavailable;
    if (isNew || !same) updateLease(context);
    return context;
  };

  const restore = () =>
    serial(async () => {
      const snapshot = await open();
      if (snapshot.link) await recheck(snapshot, true);
      else invalidate();
      return viewOf(snapshot);
    });

  const catalogue = (input) =>
    serial(async () => {
      const args = input ?? {};
      const { entity, after = null, limit = PAGE } = args;
      if (
        (entity !== 'chat' && entity !== 'feed') ||
        (after !== null &&
          (typeof after !== 'string' || !ROOM_ID.test(after))) ||
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > MAX_PAGE
      ) {
        fail('hosting/invalid');
      }
      const snapshot = await open();
      needView(args, snapshot.owner, snapshot.link);
      if (!snapshot.link) fail('hosting/offline');
      const context = await recheck(snapshot, after === null);
      const unit = await upstream(context);
      const page = await unit.catalogue({ entity, after, limit });
      checkLink(context);
      if (page?.cursor === after && after !== null) fail('hosting/response');
      const resources = parsePage(page, entity, limit).map((resource) => ({
        ...resource,
        state: context.selected.has(resource.scope) ? 'selected' : 'available',
      }));
      return { ...viewOf(snapshot), entries: resources, cursor: page.cursor };
    });

  const select = async (args, snapshot) => {
    const { scope, selected } = args;
    if (resourceOf(scope) === null || typeof selected !== 'boolean') {
      fail('hosting/invalid');
    }
    const { owner, link, saved } = snapshot;
    needView(args, owner, link);
    if (!owner) fail('auth/required');
    const has = saved.has(scope);
    if (!selected && !has) return viewOf(snapshot);
    if (selected && !has && saved.size >= MAX_SELECTED) fail('hosting/limit');
    if (selected && !link) fail('hosting/offline');
    const context = link ? await recheck(snapshot) : null;
    if (!selected && context?.selected.has(scope)) {
      const flushed = await beforeDeselect?.(scope);
      if (!flushed) {
        fail('hosting/pending');
      }
    }
    if (selected) {
      const unit = await upstream(context);
      const writable = await sendSelection(unit, scope, true);
      checkLink(context);
      const previous = saved.get(scope);
      const changed =
        !context.selected.has(scope) ||
        context.writable.has(scope) !== writable;
      saved.set(scope, link.node);
      try {
        if (!has || previous !== link.node || changed) {
          await save(owner.userId, saved, [
            {
              scope,
              allowed: true,
              writable,
              node: link.node,
            },
          ]);
        }
      } catch (error) {
        if (selectedNow(context) && !context.selected.has(scope)) {
          await sendSelection(unit, scope, false).catch(report);
        }
        throw error;
      }
      if (selectedNow(context)) {
        context.selected.add(scope);
        if (writable) context.writable.add(scope);
        else context.writable.delete(scope);
        context.unavailable.delete(scope);
        if (changed) updateLease(context);
      }
    } else {
      if (context && selectedNow(context)) {
        const unit = await upstream(context);
        await sendSelection(unit, scope, false);
        checkLink(context);
        context.selected.delete(scope);
        context.writable.delete(scope);
        context.unavailable.delete(scope);
        updateLease(context);
      }
      saved.delete(scope);
      await save(owner.userId, saved);
      notify();
    }
    return viewOf(await open());
  };

  const create = (scope, fields) =>
    serial(async () => {
      const target = resourceOf(scope);
      const { name, icon, description, created } = fields ?? {};
      if (
        target === null ||
        typeof name !== 'string' ||
        name.trim() === '' ||
        name.length > 4096 ||
        (icon !== undefined &&
          (typeof icon !== 'string' || icon.length > 64)) ||
        (description !== undefined &&
          (typeof description !== 'string' || description.length > 4096)) ||
        (created !== undefined &&
          (!Number.isSafeInteger(created) || created < 0))
      ) {
        fail('hosting/invalid');
      }
      const snapshot = await open();
      const { owner, link, saved } = snapshot;
      if (!link) fail('hosting/offline');
      if (!saved.has(scope) && saved.size >= MAX_SELECTED) {
        fail('hosting/limit');
      }
      const context = await recheck(snapshot);
      const unit = await upstream(context);
      if (typeof unit.create !== 'function') fail('hosting/unsupported');
      const reply = await unit.create({
        scope,
        fields: { name, icon, description, created },
      });
      checkLink(context);
      const { record } = reply ?? {};
      if (
        reply?.scope !== scope ||
        record?.id !== target.id ||
        record.entity !== target.entity ||
        !record.value ||
        typeof record.value !== 'object' ||
        Array.isArray(record.value)
      ) {
        fail('hosting/response');
      }
      const expected = keyOf(owner, link);
      await select({ expected, scope, selected: true }, snapshot);
      return { scope, record };
    });

  const api = {
    state: async () => viewOf(await open()),
    catalogue,
    select: (input) => serial(async () => select(input ?? {}, await open())),
  };
  proxy.register('hosted', api);
  const denied = () => fail('hosting/worker-required');
  proxy.register('hosting', {
    catalogue: denied,
    configure: denied,
    select: denied,
    create: denied,
  });
  const close = () => {
    active?.controller.abort();
    active = null;
    offlineWrites.abort();
  };

  return {
    api,
    restore,
    invalidate,
    close,
    lease,
    mayWrite,
    mayRead,
    readAccess,
    create,
  };
};

export { createHosting, codeOf, scopeOf, HOSTED_ENTITIES };
