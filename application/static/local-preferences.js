import { isDeviceId, isUserId } from './ids.js';
import { preferenceKey } from './preference-keys.js';
import { findProductRecord, productData, productId } from './storage-schema.js';
import { queueLock } from './queue-lock.js';

const ENTITY = 'local-preference';
const INSTALL = 'local:preferences';
const PRIVATE = 'local-private-preference';
const PAGE = 16;
const MAX_QUEUE = 64;
const SETTINGS = 'xxii:settings';
const SPEECH = 'xxii:speech-language:';
const ICE = 'xxii:ice';
const encoder = new TextEncoder();

const changed = () => new Error('Local preference account changed');

const readInstallPreference = async (storage, key, options = {}) => {
  if (preferenceKey(key)?.group !== 'install') {
    throw new TypeError('Not an installation preference');
  }
  const record = await findProductRecord(storage, key, {
    ...options,
    entity: ENTITY,
    scope: INSTALL,
  });
  if (record?.scope !== INSTALL || record.entity !== ENTITY) return null;
  const { value, key: stored } = record.data;
  return stored === key && typeof value === 'string' ? value : null;
};

const createLocalPreferences = (options) => {
  const { storage, proxy, account, report, onChange } = options;
  let lifetime = new AbortController();
  let epoch = crypto.randomUUID();
  let version = 0;

  const invalidate = () => {
    lifetime.abort();
    lifetime = new AbortController();
    epoch = crypto.randomUUID();
    proxy.broadcast('localprefs/invalidated', {});
  };

  const leaseOf = async (expected) => {
    const { signal } = lifetime;
    const guard = epoch;
    const own = await account();
    if (signal.aborted) throw changed();
    const valid = isUserId(own?.userId) && isDeviceId(own.deviceId);
    const user = valid ? own.userId : null;
    const device = valid ? own.deviceId : null;
    const binding = `${guard}/${user ?? ''}/${device ?? ''}`;
    if (expected !== undefined && expected !== binding) throw changed();
    const check = async () => {
      const latest = await account();
      if (
        signal.aborted ||
        (latest?.userId ?? null) !== user ||
        (latest?.deviceId ?? null) !== device
      ) {
        throw changed();
      }
    };
    return { binding, user, scope: `${INSTALL}:${user}`, signal, check };
  };

  const state = async () => {
    const lease = await leaseOf();
    return { binding: lease.binding, user: lease.user, version };
  };

  const readValue = async (lease, key) => {
    const record = await findProductRecord(storage, key, {
      entity: ENTITY,
      scope: lease.scope,
    });
    await lease.check();
    if (record?.scope !== lease.scope || record.entity !== ENTITY) return null;
    const { value, key: stored } = record.data;
    return stored === key && typeof value === 'string' ? value : null;
  };

  const appSettings = async (userId) => {
    const lease = await leaseOf();
    if (lease.user !== userId || userId === null) return null;
    const value = await readValue(lease, SETTINGS);
    if (value === null) return null;
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  };

  const accountValue = async (key) => {
    if (preferenceKey(key)?.group !== 'account') {
      throw new TypeError('Not an account preference');
    }
    const lease = await leaseOf();
    if (lease.user === null) return null;
    return readValue(lease, key);
  };

  const recordPage = async ({
    binding,
    group,
    after = null,
    watch = false,
  } = {}) => {
    if (
      typeof binding !== 'string' ||
      !['install', 'account'].includes(group) ||
      (after !== null && preferenceKey(after)?.group !== group)
    ) {
      throw new Error('Invalid local preference query');
    }
    const lease = await leaseOf(binding);
    if (
      (group === 'account' && lease.user === null) ||
      (watch && group !== 'account')
    ) {
      return { items: [], next: null };
    }
    const scope = group === 'install' ? INSTALL : lease.scope;
    const externalId = { gt: after ?? '' };
    if (watch) externalId.prefix = SPEECH;
    const result = await storage.query({
      entity: ENTITY,
      scope,
      where: { externalId },
      sort: 'externalId',
      limit: PAGE + 1,
    });
    const rows = result.items.map(({ data }) => data);
    if (watch && (after === null || after < SETTINGS)) {
      const settings = await findProductRecord(storage, SETTINGS, {
        entity: ENTITY,
        scope,
      });
      if (settings) {
        rows.unshift(productData(ENTITY, settings.id, settings.data));
      }
    }
    await lease.check();
    if (result.truncated) throw new Error('Local preference query incomplete');
    const records = rows.slice(0, PAGE);
    for (const data of records) {
      if (
        data.key !== data.externalId ||
        typeof data.value !== 'string' ||
        preferenceKey(data.key)?.group !== group
      ) {
        throw new Error('Local preference record mismatch');
      }
    }
    return {
      items: records.map(({ key, value }) => [key, value]),
      next: rows.length <= PAGE ? null : records.at(-1).key,
    };
  };

  const icePage = async (lease) => {
    const record = await findProductRecord(storage, ICE, {
      entity: PRIVATE,
      scope: lease.scope,
    });
    await lease.check();
    const value = record?.data.value;
    const isIce =
      record?.scope === lease.scope &&
      record.entity === PRIVATE &&
      record.data.key === ICE &&
      typeof value === 'string';
    return { items: isIce ? [[ICE, value]] : [], next: null };
  };

  const privatePage = async ({ binding, after = null, watch = false } = {}) => {
    if (
      typeof binding !== 'string' ||
      (after !== null && preferenceKey(after)?.group !== 'private')
    ) {
      throw new Error('Invalid private preference query');
    }
    const lease = await leaseOf(binding);
    if (lease.user === null) return { items: [], next: null };
    if (watch) return icePage(lease);
    const where = after === null ? {} : { externalId: { gt: after } };
    const query = {
      entity: PRIVATE,
      scope: lease.scope,
      where,
      sort: 'externalId',
      limit: PAGE + 1,
    };
    const result = await storage.query(query);
    if (result.truncated) {
      throw new Error('Private preference query incomplete');
    }
    const items = [];
    let used = 0;
    for (const { data } of result.items) {
      const { key, value } = data;
      const entry = preferenceKey(key);
      if (entry?.group !== 'private' || typeof value !== 'string') continue;
      const length = encoder.encode(value).length;
      if (
        items.length >= PAGE ||
        (items.length && used + length > 512 * 1024)
      ) {
        break;
      }
      used += length;
      items.push([key, value]);
    }
    await lease.check();
    const last = items.at(-1)?.[0] ?? null;
    const next = items.length < result.items.length ? last : null;
    return { items, next };
  };

  const commit = queueLock({
    limit: MAX_QUEUE,
    busy: () => new Error('Local preferences are busy'),
  });

  const saveRecord = async (lease, entity, scope, key, value, previous) => {
    const id = productId(entity, scope, key);
    const current = await storage.readRecord(id);
    if (
      current &&
      (current.entity !== entity ||
        current.scope !== scope ||
        current.data?.key !== key ||
        current.data?.externalId !== key)
    ) {
      throw new Error('Local preference record mismatch');
    }
    if (
      entity === PRIVATE &&
      key.startsWith('xxii:contact-trust:') &&
      previous !== (current?.data.value ?? null)
    ) {
      throw new Error('Contact verification changed');
    }
    if (value === null && !current) return;
    if (entity === PRIVATE && value !== null) {
      await storage.keys.loadOrCreate('xxii-preferences', 'data');
    }
    const options = {
      entity,
      scope,
      sync: 'local',
      revision: current?.revision,
      signal: lease.signal,
    };
    await lease.check();
    const saved =
      value === null
        ? await storage.delete(id, options)
        : await storage.set(
            id,
            productData(entity, key, { key, value }),
            options,
          );
    if (saved === false) throw new Error('Local preference changed');
  };

  const save = async ({ binding, key, value, previous } = {}, isPrivate) => {
    const entry = preferenceKey(key);
    if (
      typeof binding !== 'string' ||
      !entry ||
      (entry.group === 'private') !== isPrivate ||
      (value !== null &&
        (typeof value !== 'string' ||
          encoder.encode(value).length > entry.limit))
    ) {
      throw new Error('Invalid local preference');
    }
    const lease = await leaseOf(binding);
    if (entry.group !== 'install' && lease.user === null) throw changed();
    return commit(async () => {
      await lease.check();
      try {
        if (isPrivate) {
          await saveRecord(lease, PRIVATE, lease.scope, key, value, previous);
        } else {
          const scope = entry.group === 'install' ? INSTALL : lease.scope;
          await saveRecord(lease, ENTITY, scope, key, value, previous);
        }
      } catch (error) {
        if (!lease.signal.aborted) report(error);
        throw new Error('Could not save local preference');
      }
      await lease.check();
      version++;
      proxy.broadcast('localprefs/changed', {});
      onChange?.(key);
      return { version };
    });
  };

  proxy.register('localprefs', {
    state,
    page: recordPage,
    privatePage,
    write: (input) => save(input, false),
    writePrivate: (input) => save(input, true),
  });
  return { invalidate, appSettings, accountValue };
};

export { createLocalPreferences, readInstallPreference };
