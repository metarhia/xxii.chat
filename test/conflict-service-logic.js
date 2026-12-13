'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { open } = require('globalstorage');
const { createHub } = require('./fixtures/uplink-hub.js');

const load = () => import('../application/static/conflict-service.js');
const loadRules = () => import('../application/static/conflict-strategies.js');

const merge = ({ heads }) => {
  const titles = heads.map(({ value }) => value.title).sort();
  return { value: { title: titles.join('+'), body: 'x' } };
};
const resolvers = { merge };
const schema = {
  entities: { doc: { strategy: 'versioned', sync: 'history' } },
};

const settle = () => new Promise((resolve) => void setTimeout(resolve, 40));

const KEY = 'xxii:conflicts:doc';

const create = async (t, options = {}) => {
  const { createConflictService } = await load();
  const { saved, absence } = options;
  const available = options.resolvers ?? resolvers;
  const hub = await createHub(t, { schema });
  const phone = await open({
    memory: true,
    schema,
    resolvers: available,
    absence,
  });
  t.after(() => phone.close());
  const prefs = new Map(saved ? [[KEY, saved]] : []);
  const sent = [];
  const reports = [];
  const unit = {};
  const proxy = {
    register: (name, api) => Object.assign(unit, { name, ...api }),
    broadcast: (name, detail) => sent.push([name, detail]),
  };
  const service = createConflictService({
    storage: phone,
    proxy,
    preferences: { read: async (key) => prefs.get(key) ?? null },
    report: (error) => reports.push(error),
    resolvers: ['merge'],
    ...options.service,
  });
  t.after(() => service.close());
  await hub.attach(phone, 'phone');
  const id = await phone.insert(
    { title: 'base', body: 'x' },
    { entity: 'doc' },
  );
  await phone.sync.sync();
  return { hub, phone, id, unit, sent, reports, prefs, service };
};

const diverge = async ({ hub, phone, id }, wait = 0) => {
  await phone.update(id, { title: 'phone' });
  await hub.storage.update(id, { title: 'hub' });
  if (wait > 0) await new Promise((resolve) => void setTimeout(resolve, wait));
  await phone.sync.sync();
  await settle();
};

test('a conflict is described with versions and merged work', async (t) => {
  const env = await create(t);
  const { phone, id, unit, sent } = env;
  await phone.update(id, { title: 'phone', body: 'y' });
  await env.hub.storage.update(id, { title: 'hub' });
  await phone.sync.sync();
  await settle();
  assert.deepEqual(sent.at(-1), ['conflicts/changed', { id, entity: 'doc' }]);
  const page = await unit.list();
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].id, id);
  const found = await unit.describe({ id });
  const { conflict, offered, saved } = found;
  assert.equal(conflict.reason, 'conflict');
  assert.equal(conflict.stale, false);
  assert.equal(conflict.heads.length, 2);
  const origins = conflict.heads.map((head) => head.origin).sort();
  assert.deepEqual(origins, ['local', 'remote']);
  const local = conflict.heads.find((head) => head.origin === 'local');
  assert.equal(local.value.title, 'phone');
  assert.deepEqual(conflict.base.value, { title: 'base', body: 'x' });
  assert.equal(conflict.merged.body, 'y');
  assert.deepEqual(conflict.paths, [['title']]);
  assert.equal(saved, null);
  const names = offered.map(({ strategy }) => strategy);
  assert.deepEqual(names, [
    'manual',
    'prefer-local',
    'prefer-remote',
    'keep-both',
    'custom',
  ]);
  assert.equal(await unit.describe({ id: 'missing-record' }), null);
});

test('every strategy resolves through the library checks', async (t) => {
  const keep = async (strategy, extra, expected) => {
    const env = await create(t);
    await diverge(env);
    const { conflict } = await env.unit.describe({ id: env.id });
    const outcome = await env.unit.resolve({
      id: env.id,
      key: conflict.key,
      strategy,
      ...extra,
    });
    assert.equal(outcome.status, expected.status, JSON.stringify(outcome));
    return env;
  };
  const local = await keep('prefer-local', {}, { status: 'resolved' });
  assert.equal((await local.phone.get(local.id)).title, 'phone');
  const remote = await keep('prefer-remote', {}, { status: 'resolved' });
  assert.equal((await remote.phone.get(remote.id)).title, 'hub');
  const value = { title: 'typed', body: 'z' };
  const manual = await keep('manual', { value }, { status: 'resolved' });
  assert.deepEqual(await manual.phone.get(manual.id), value);
  const custom = await keep(
    'custom',
    { resolver: 'merge' },
    { status: 'resolved' },
  );
  assert.equal((await custom.phone.get(custom.id)).title, 'hub+phone');
  const both = await keep('keep-both', {}, { status: 'kept' });
  const after = await both.unit.describe({ id: both.id });
  assert.equal(after.conflict.kept, true);
  assert.equal(
    after.offered.some(({ strategy }) => strategy === 'keep-both'),
    false,
  );
});

test('a changed conflict is reported so the dialog can re-read', async (t) => {
  const env = await create(t);
  await diverge(env);
  const { unit, id } = env;
  const first = await unit.describe({ id });
  const ok = await unit.resolve({
    id,
    key: first.conflict.key,
    strategy: 'prefer-local',
  });
  assert.equal(ok.status, 'resolved');
  const late = await unit.resolve({
    id,
    key: first.conflict.key,
    strategy: 'prefer-remote',
  });
  assert.deepEqual(late.error, {
    code: 'ECONFLICT',
    message: 'Conflict changed',
    changed: true,
  });
  assert.equal((await env.phone.get(id)).title, 'phone');
});

test('an inapplicable strategy fails visibly and writes nothing', async (t) => {
  const env = await create(t);
  await diverge(env);
  const { unit, id, phone } = env;
  const { conflict } = await unit.describe({ id });
  const stray = await unit.resolve({
    id,
    key: conflict.key,
    strategy: 'prefer-local',
    prefer: 'not-a-head',
  });
  assert.equal(stray.error.code, 'EINVALID');
  assert.equal(stray.error.changed, false);
  const authority = await unit.resolve({
    id,
    key: conflict.key,
    strategy: 'prefer-authority',
  });
  assert.equal(authority.error.code, 'EINVALID');
  assert.match(authority.error.message, /not offered/);
  const unknown = await unit.resolve({
    id,
    key: conflict.key,
    strategy: 'custom',
    resolver: 'other',
  });
  assert.equal(unknown.error.code, 'EINVALID');
  await assert.rejects(
    unit.resolve({ id, key: conflict.key, strategy: 'invented' }),
    TypeError,
  );
  assert.equal((await phone.conflict(id)).key, conflict.key);
});

test('a saved preference resolves new conflicts of its kind', async (t) => {
  const { formatPreference } = await loadRules();
  const saved = formatPreference({ strategy: 'prefer-remote' });
  const env = await create(t, { saved });
  await diverge(env);
  assert.equal(await env.phone.conflict(env.id), null);
  assert.equal((await env.phone.get(env.id)).title, 'hub');
  assert.deepEqual(env.sent.at(-1), ['conflicts/changed', {}]);
});

test('manual and unusable preferences leave it to the user', async (t) => {
  const { formatPreference } = await loadRules();
  const cases = [
    formatPreference({ strategy: 'manual' }),
    formatPreference({ strategy: 'prefer-authority' }),
    formatPreference({ strategy: 'custom', resolver: 'unregistered' }),
    'not json',
  ];
  for (const saved of cases) {
    const env = await create(t, { saved });
    await diverge(env);
    assert.notEqual(await env.phone.conflict(env.id), null, saved);
    const last = env.sent.at(-1);
    assert.deepEqual(last, [
      'conflicts/changed',
      { id: env.id, entity: 'doc' },
    ]);
  }
});

test('a refused automatic choice is shown with the conflict', async (t) => {
  const { formatPreference } = await loadRules();
  const saved = formatPreference({ strategy: 'custom', resolver: 'merge' });
  const bad = { merge: () => ({ value: 42 }) };
  const env = await create(t, { saved, resolvers: bad });
  await diverge(env);
  assert.notEqual(await env.phone.conflict(env.id), null);
  const { refused } = await env.unit.describe({ id: env.id });
  assert.equal(refused.changed, false);
  assert.equal(typeof refused.message, 'string');
  assert.deepEqual(env.sent.at(-1), [
    'conflicts/changed',
    { id: env.id, entity: 'doc' },
  ]);
});

test('a conflict left by a stale recovery says so', async (t) => {
  const env = await create(t, { absence: 30 });
  const recovered = [];
  env.phone.on('recovered', (event) => recovered.push(event));
  await diverge(env, 60);
  const { conflict } = await env.unit.describe({ id: env.id });
  assert.equal(conflict.stale, true);
  assert.deepEqual(recovered[0].conflicts, [env.id]);
  env.service.recovered(recovered[0].conflicts);
  await settle();
  assert.deepEqual(env.sent.at(-1), [
    'conflicts/changed',
    { recovered: [env.id] },
  ]);
});

test('a collection with an authority offers only its own rule', async () => {
  const { offeredStrategies, planFor } = await loadRules();
  const conflict = {
    kept: false,
    heads: [
      { revision: 'a', origin: 'local' },
      { revision: 'b', origin: 'remote' },
    ],
  };
  const context = { hasAuthority: true, isAuthority: false, resolvers: ['m'] };
  assert.deepEqual(offeredStrategies(conflict, context), []);
  const offered = offeredStrategies(conflict, {
    ...context,
    isAuthority: true,
  });
  assert.deepEqual(offered, [{ strategy: 'prefer-authority' }]);
  assert.equal(planFor({ strategy: 'prefer-local' }, conflict, offered), null);
  assert.deepEqual(
    planFor({ strategy: 'prefer-authority' }, conflict, offered),
    { strategy: 'prefer-authority' },
  );
});

test('storage errors make the tabs look at the conflicts again', async () => {
  const { createConflictService } = await load();
  const storage = Object.assign(new EventEmitter(), {
    entity: () => ({}),
  });
  const sent = [];
  const service = createConflictService({
    storage,
    proxy: {
      register() {},
      broadcast: (name, detail) => sent.push([name, detail]),
    },
    preferences: { read: async () => null },
    report: assert.ifError,
  });
  storage.emit('error', new Error('merge refused'));
  await settle();
  assert.deepEqual(sent, [['conflicts/changed', {}]]);
  service.close();
  assert.equal(storage.listenerCount('error'), 0);
});

test('saved choices round-trip and reject anything else', async () => {
  const { parsePreference, formatPreference, preferenceKey } =
    await loadRules();
  const custom = { strategy: 'custom', resolver: 'merge' };
  for (const choice of [
    { strategy: 'manual' },
    { strategy: 'prefer-local' },
    { strategy: 'keep-both' },
    custom,
  ]) {
    assert.deepEqual(parsePreference(formatPreference(choice)), choice);
  }
  assert.equal(parsePreference('{"strategy":"custom"}'), null);
  assert.equal(parsePreference('{"strategy":"automatic"}'), null);
  assert.equal(parsePreference(null), null);
  assert.equal(preferenceKey('doc'), 'xxii:conflicts:doc');
  const { preferenceKey: group } =
    await import('../application/static/preference-keys.js');
  assert.equal(group('xxii:conflicts:doc').group, 'account');
  assert.equal(group(`xxii:conflicts:${'x'.repeat(129)}`), null);
});
