import { sha256Hex } from './hash.js';
import { isDeviceId, isUserId } from './ids.js';
import { preferenceKey } from './preference-keys.js';

const ENTITY = 'local-preference';
const INSTALL = 'local:preferences';
const PRIVATE = 'private/preferences';
const FILE = /^([a-f0-9]{64})\.json$/;
const PAGE = 16;
const MAX_QUEUE = 64;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

const keyOf = (scope, key) => sha256Hex(encoder.encode(`${scope}\0${key}`));

const changed = () => new Error('Local preference account changed');

const createLocalPreferences = ({
  replica,
  proxy,
  account,
  privateStore,
  report,
}) => {
  let lifetime = new AbortController();
  let epoch = crypto.randomUUID();
  let version = 0;
  let tail = Promise.resolve();
  let queued = 0;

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

  const appSettings = async (userId) => {
    const lease = await leaseOf();
    if (lease.user !== userId || userId === null) return null;
    const key = 'xxii:settings';
    const id = await keyOf(lease.scope, key);
    const record = await replica.read(id);
    await lease.check();
    if (record?.scope !== lease.scope || record.entity !== ENTITY) return null;
    const { value, key: stored } = record.data;
    if (stored !== key || typeof value !== 'string') return null;
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  };

  const recordPage = async ({
    binding,
    group,
    after = null,
    watch = false,
  } = {}) => {
    if (
      typeof binding !== 'string' ||
      !['install', 'account'].includes(group)
    ) {
      throw new Error('Invalid local preference query');
    }
    const lease = await leaseOf(binding);
    if (group === 'account' && lease.user === null) {
      return { items: [], next: null };
    }
    const scope = group === 'install' ? INSTALL : lease.scope;
    const filters =
      after === null ? [] : [{ field: 'id', op: 'gt', value: after }];
    const result = await replica.query(
      { entity: ENTITY, scope, filters, limit: PAGE },
      ({ data }) =>
        typeof data?.value === 'string' &&
        preferenceKey(data.key)?.group === group &&
        (!watch ||
          data.key === 'xxii:settings' ||
          data.key.startsWith('xxii:speech-language:')),
    );
    await lease.check();
    return {
      items: result.records.map(({ data }) => [data.key, data.value]),
      next: result.nextOffset === null ? null : result.records.at(-1).id,
    };
  };

  const directory = (lease) => `${PRIVATE}/${lease.user}`;

  const readPrivate = async (files, folder, file, scope) => {
    const bytes = await files.read(`${folder}/${file}`);
    if (!bytes || bytes.length > 2 * 1024 * 1024) return null;
    try {
      const { key, value } = JSON.parse(decoder.decode(bytes));
      const entry = preferenceKey(key);
      if (typeof value === 'string' && entry?.group === 'private') {
        const id = await keyOf(scope, key);
        if (
          `${id}.json` === file &&
          encoder.encode(value).length <= entry.limit
        ) {
          return [key, value];
        }
      }
    } catch {
      return null;
    }
    return null;
  };

  const privatePage = async ({ binding, after = null } = {}) => {
    if (typeof binding !== 'string' || (after !== null && !FILE.test(after))) {
      throw new Error('Invalid private preference query');
    }
    const lease = await leaseOf(binding);
    if (lease.user === null) return { items: [], next: null };
    const files = privateStore();
    const folder = directory(lease);
    const names = (await files.list(folder))
      .filter((name) => FILE.test(name) && (after === null || name > after))
      .sort();
    const items = [];
    let used = 0;
    let next = null;
    for (const name of names.slice(0, PAGE)) {
      const value = await readPrivate(files, folder, name, lease.scope);
      if (value !== null) {
        const length = encoder.encode(value[1]).length;
        if (items.length && used + length > 512 * 1024) break;
        used += length;
        items.push(value);
      }
      next = name;
    }
    await lease.check();
    if (next === names.at(-1)) next = null;
    return { items, next };
  };

  const commit = (action) => {
    if (queued >= MAX_QUEUE) throw new Error('Local preferences are busy');
    queued++;
    const next = tail.then(action).finally(() => queued--);
    tail = next.catch(() => {});
    return next;
  };

  const saveRecord = async (lease, scope, key, value) => {
    const id = await keyOf(scope, key);
    const current = await replica.read(id);
    if (
      current &&
      (current.entity !== ENTITY ||
        current.scope !== scope ||
        current.data?.key !== key)
    ) {
      throw new Error('Local preference record mismatch');
    }
    if (value === null && !current) return;
    const mutation = {
      op: value === null ? 'evict-state' : 'assign',
      id,
      entity: ENTITY,
      scope,
      sync: false,
      expectedRevision: current?.revision,
    };
    if (value !== null) mutation.fields = { key, value };
    await replica.mutate([mutation], {
      signal: lease.signal,
      confirm: lease.check,
    });
  };

  const savePrivate = async (lease, key, value, previous) => {
    const files = privateStore();
    const id = await keyOf(lease.scope, key);
    const folder = directory(lease);
    const file = `${id}.json`;
    const path = `${folder}/${file}`;
    if (key.startsWith('xxii:contact-trust:')) {
      const found = await readPrivate(files, folder, file, lease.scope);
      if (previous !== (found?.[1] ?? null)) {
        throw new Error('Contact verification changed');
      }
    }
    await lease.check();
    if (value === null) {
      await files.remove(path);
    } else {
      await files.write(path, encoder.encode(JSON.stringify({ key, value })));
    }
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
          await savePrivate(lease, key, value, previous);
        } else {
          const scope = entry.group === 'install' ? INSTALL : lease.scope;
          await saveRecord(lease, scope, key, value);
        }
      } catch (error) {
        if (!lease.signal.aborted) report(error);
        throw new Error('Could not save local preference');
      }
      await lease.check();
      version++;
      proxy.broadcast('localprefs/changed', {});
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
  return { invalidate, appSettings };
};

export { createLocalPreferences };
