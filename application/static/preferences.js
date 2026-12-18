import { preferenceKey } from './preference-keys.js';

const PREFERENCES_RESET = 'xxii:local-preferences-reset';
const MAX_PENDING = 256;
const encoder = new TextEncoder();
let connection = null;
let unit = null;
let snapshot = null;
let generation = 0;
let loaded = new Map();
let pending = new Map();
let writing = Promise.resolve();
let writes = 0;
let loading = null;
let requested = false;
let watch = false;

const emit = (key) =>
  globalThis.window?.dispatchEvent(
    new globalThis.StorageEvent('storage', { key }),
  );

const reset = () => {
  generation++;
  snapshot = null;
  loaded = new Map();
  pending = new Map();
  writing = Promise.resolve();
  writes = 0;
  globalThis.window?.dispatchEvent(new Event(PREFERENCES_RESET));
  emit(null);
};

const warn = () => console.warn('Could not access local preferences');

const pageAll = async (load) => {
  const entries = [];
  let after = null;
  do {
    const page = await load(after);
    entries.push(...page.items);
    after = page.next;
  } while (after !== null);
  return entries;
};

const visible = (base = loaded) => {
  const copy = new Map(base);
  for (const [key, { value }] of pending) {
    if (value === null) copy.delete(key);
    else copy.set(key, value);
  }
  return copy;
};

const valueOf = (key) => {
  if (pending.has(key)) return pending.get(key).value;
  return loaded.get(key) ?? null;
};

const apply = (header, entries) => {
  const before = visible();
  loaded = new Map(entries);
  snapshot = header;
  const after = visible();
  const names = new Set([...before.keys(), ...after.keys()]);
  for (const key of names) {
    if (before.get(key) !== after.get(key)) emit(key);
  }
};

const refreshLocalPreferences = () => {
  if (!unit || !connection.active) return Promise.resolve();
  requested = true;
  loading ??= (async () => {
    do {
      requested = false;
      const active = unit;
      const isWatch = watch;
      let mark = generation;
      try {
        const first = await active.state();
        if (mark !== generation) continue;
        const { binding } = first;
        if (snapshot && snapshot.binding !== binding) {
          reset();
          mark = generation;
        }
        const [install, account, secrets] = await Promise.all([
          isWatch
            ? []
            : pageAll((after) =>
                active.page({ binding, group: 'install', after }),
              ),
          pageAll((after) =>
            active.page({ binding, group: 'account', after, watch: isWatch }),
          ),
          pageAll((after) =>
            active.privatePage({ binding, after, watch: isWatch }),
          ),
        ]);
        const latest = await active.state();
        if (mark !== generation || active !== unit) continue;
        if (latest.binding !== binding || latest.version !== first.version) {
          requested = true;
          continue;
        }
        apply(latest, [...install, ...account, ...secrets]);
      } catch (error) {
        if (mark === generation && !requested) throw error;
      }
    } while (requested && connection?.active);
  })().finally(() => {
    loading = null;
  });
  return loading;
};

const hasLocalPreferences = (user) => snapshot?.user === user;

const reload = () => refreshLocalPreferences().catch(warn);
const invalidate = () => {
  reset();
  reload();
};

const bindLocalPreferences = async (metacom, options = {}) => {
  const api = metacom.api.localprefs;
  if (!api?.state) throw new Error('Local preferences are unavailable');
  const nextWatch = options.watch === true;
  if (connection !== metacom || api !== unit || watch !== nextWatch) {
    unit?.off('changed', reload);
    unit?.off('invalidated', invalidate);
    connection?.off('open', reload);
    connection?.off('close', reset);
    if (connection) reset();
    connection = metacom;
    unit = api;
    watch = nextWatch;
    unit.on('changed', reload);
    unit.on('invalidated', invalidate);
    connection.on('open', reload);
    connection.on('close', reset);
  }
  await refreshLocalPreferences();
};

const save = (key, value) => {
  const entry = preferenceKey(key);
  if (
    !entry ||
    !snapshot ||
    !connection.active ||
    (watch && entry.group === 'private') ||
    (entry.group !== 'install' && snapshot.user === null) ||
    (value !== null &&
      (typeof value !== 'string' || encoder.encode(value).length > entry.limit))
  ) {
    throw new Error('Local preference cannot be saved');
  }
  const before = valueOf(key);
  if (before === value) return writing;
  if (writes >= MAX_PENDING) {
    throw new Error('Local preferences are busy');
  }
  const operation = { value };
  const active = unit;
  const { binding } = snapshot;
  const mark = generation;
  const contact = key.startsWith('xxii:contact-trust:');
  const change = async () => {
    if (
      snapshot?.binding !== binding ||
      (!contact && pending.get(key) !== operation)
    ) {
      return;
    }
    try {
      const write =
        entry.group === 'private' ? active.writePrivate : active.write;
      await write({
        binding,
        key,
        value,
        previous: contact ? before : undefined,
      });
      if (snapshot?.binding !== binding) return;
      if (value === null) loaded.delete(key);
      else loaded.set(key, value);
    } catch (error) {
      if (snapshot?.binding === binding) {
        reload();
        if (pending.get(key) === operation) {
          pending.delete(key);
          if (before !== value) emit(key);
        }
      }
      throw error;
    } finally {
      if (pending.get(key) === operation) pending.delete(key);
    }
  };
  pending.set(key, operation);
  writes++;
  const result = writing.then(change).finally(() => {
    if (mark === generation) writes--;
  });
  writing = result.catch(warn);
  return result;
};

const validStorage = (usable) => ({
  entries() {
    return usable() ? visible().entries() : [][Symbol.iterator]();
  },
  get length() {
    return usable() ? visible().size : 0;
  },
  key(index) {
    if (!usable()) return null;
    return [...visible().keys()][index] ?? null;
  },
  getItem(key) {
    if (!usable()) return null;
    return valueOf(key);
  },
  setItem(key, value) {
    if (!usable()) throw new Error('Local preference account changed');
    return save(key, value);
  },
  removeItem(key) {
    if (!usable()) throw new Error('Local preference account changed');
    return save(key, null);
  },
});

const preferences = validStorage(() => snapshot !== null);

const preferencesFor = (owner) =>
  validStorage(() => Boolean(owner) && snapshot?.user === owner);

const captureLocalPreferences = () => {
  const current = snapshot?.binding;
  const active = () => current !== undefined && snapshot?.binding === current;
  return { storage: validStorage(active), active };
};

const preferenceEntries = (storage, prefix) => {
  const entries = [];
  if (typeof storage.entries === 'function') {
    for (const [key, value] of storage.entries()) {
      if (key.startsWith(prefix)) {
        entries.push([key.slice(prefix.length), value]);
      }
    }
    return entries;
  }
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith(prefix)) {
      entries.push([key.slice(prefix.length), storage.getItem(key)]);
    }
  }
  return entries;
};

export { PREFERENCES_RESET, preferences, preferencesFor, preferenceEntries };
export {
  bindLocalPreferences,
  hasLocalPreferences,
  refreshLocalPreferences,
  captureLocalPreferences,
};
