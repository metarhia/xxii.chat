'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./fixtures/multi-device/personal-state-fixture.js');

const ENTITIES = [
  'app-settings',
  'saved-messages',
  'hidden',
  'sidebar-pins',
  'blocked-contacts',
  'drafts',
  'video-history',
  'video-playlists',
  'playlist-items',
];

const read = async (device, id) => {
  await device.state.refresh(id);
  return device.state.read(id);
};

const snapshotOf = (device) => {
  const result = {};
  for (const entity of ENTITIES) {
    for (const id of device.replica.keys(entity)) {
      result[id] = device.replica.get(id);
    }
  }
  return result;
};

const boot = async (lib, names, options = {}) => {
  const devices = names.map((name) => fx.createDevice(lib, name, options));
  for (const device of devices) await device.state.start();
  return devices;
};

test('three devices edit independent entries concurrently', async () => {
  const lib = await fx.load();
  for (const seed of [1, 7, 42, 99]) {
    const [a, b, c] = await boot(lib, ['a', 'b', 'c']);
    await a.state.act('app-settings', {
      type: 'set',
      fields: { theme: 'light' },
    });
    await b.state.act('app-settings', {
      type: 'set',
      fields: { textSize: 'xl' },
    });
    await c.state.act('app-settings', { type: 'set', fields: { ring: false } });
    const note = { chat: 'general', id: 'm1', text: 'one' };
    await a.state.act('saved-messages', {
      type: 'put',
      key: 'general/m1',
      fields: note,
    });
    await b.state.act('saved-messages', {
      type: 'put',
      key: 'general/m2',
      fields: { ...note, id: 'm2', text: 'two' },
    });
    await c.state.act('hidden', {
      type: 'put',
      key: 'chats:x',
      fields: { kind: 'chats', id: 'x', at: 0 },
    });
    await fx.converge([a, b, c], seed);
    assert.deepEqual(snapshotOf(a), snapshotOf(b));
    assert.deepEqual(snapshotOf(b), snapshotOf(c));
    for (const device of [a, b, c]) {
      const settings = await read(device, 'app-settings');
      assert.equal(settings.theme, 'light');
      assert.equal(settings.textSize, 'xl');
      assert.equal(settings.ring, false);
      assert.equal(settings.density, 'comfortable');
      const saved = await read(device, 'saved-messages');
      assert.deepEqual(
        saved.map((item) => item.key),
        ['general/m1', 'general/m2'],
      );
      assert.equal((await read(device, 'hidden')).length, 1);
    }
  }
});

test('a delete tombstone beats a concurrent edit of other fields', async () => {
  const lib = await fx.load();
  const [a, b] = await boot(lib, ['a', 'b']);
  const key = 'general/m1';
  await a.state.act('saved-messages', {
    type: 'put',
    key,
    fields: { text: 'x' },
  });
  await fx.converge([a, b]);
  await b.state.act('saved-messages', { type: 'remove', key });
  await fx.converge([a, b]);
  assert.equal((await read(a, 'saved-messages')).length, 0);
  const again = { type: 'put', key, fields: { text: 'y' } };
  await a.state.act('saved-messages', again);
  await fx.converge([a, b]);
  assert.equal((await read(b, 'saved-messages'))[0].text, 'y');
});

test('block wins over a concurrent unblock', async () => {
  const lib = await fx.load();
  const [a, b, c] = await boot(lib, ['a', 'b', 'c']);
  const block = (blocked) => ({ type: 'block', key: 'peer-1', blocked });
  await a.state.act('blocked-contacts', block(true));
  await fx.converge([a, b, c]);
  await b.state.act('blocked-contacts', block(false));
  await c.state.act('blocked-contacts', block(false));
  await a.state.act('blocked-contacts', block(false));
  await a.state.act('blocked-contacts', block(true));
  await fx.converge([a, b, c], 3);
  for (const device of [a, b, c]) {
    assert.deepEqual(await read(device, 'blocked-contacts'), ['peer-1']);
  }
  await c.state.act('blocked-contacts', block(false));
  await fx.converge([a, b, c], 5);
  for (const device of [a, b, c]) {
    assert.deepEqual(await read(device, 'blocked-contacts'), []);
  }
});

test('a draft of a chat is one record: later fields hold', async () => {
  const lib = await fx.load();
  const [a, b] = await boot(lib, ['a', 'b']);
  const edit = (input) => ({ type: 'edit', key: 'general', input });
  await a.state.act('drafts', edit({ text: 'hello' }));
  await fx.converge([a, b]);
  const mentions = [['peer-2', 'Alex']];
  const files = [{ id: 'f1', name: 'a.png' }];
  await b.state.act('drafts', edit({ text: 'hello from b', mentions, files }));
  await fx.converge([a, b], 11);
  const one = (await read(a, 'drafts')).get('general');
  assert.equal(one.current.text, 'hello from b');
  assert.deepEqual(one.current.mentions, mentions);
  assert.deepEqual(one.current.files, files);
  assert.equal(one.conflicts.length, 0);
  await b.state.act('drafts', { type: 'clear', key: 'general' });
  await fx.converge([a, b], 17);
  assert.equal((await read(a, 'drafts')).size, 0);
});

test('watch progress follows the latest write and allows rewind', async () => {
  const lib = await fx.load();
  const [a, b] = await boot(lib, ['a', 'b']);
  const href = `/watch.html#${'ab'.repeat(32)}.token.key.`;
  const item = { vid: 'ab'.repeat(32), href, name: 'Clip' };
  const progress = (time) => ({ type: 'progress', item: { ...item, time } });
  await a.state.act('video-history', progress(300));
  await fx.converge([a, b]);
  await b.state.act('video-history', progress(10));
  await fx.converge([a, b]);
  assert.equal((await read(a, 'video-history'))[0].time, 10);
  await a.state.act('video-history', progress(40));
  await fx.converge([a, b]);
  assert.equal((await read(b, 'video-history'))[0].time, 40);
  await b.state.act('video-history', { type: 'forget', item });
  await fx.converge([a, b]);
  assert.equal((await read(a, 'video-history')).length, 0);
});

test('history and playlists keep positive durations in seconds', async () => {
  const lib = await fx.load();
  const [a, b] = await boot(lib, ['a', 'b']);
  const vid = 'ab'.repeat(32);
  const href = `/watch.html#${vid}.token.key.`;
  const video = { vid, href, name: 'Clip', duration: 75.5 };
  const item = { ...video, time: 10 };
  await a.state.act('video-history', { type: 'progress', item });
  await a.state.act('playlist-items', { type: 'add', list: 'later', video });
  await fx.converge([a, b]);
  const [watched] = await read(b, 'video-history');
  const [later] = await read(b, 'playlist-items');
  assert.equal(watched.duration, 75.5);
  assert.deepEqual(later.entries[0].video, video);
  for (const duration of [0, -1, NaN, Infinity, '75', null]) {
    const { checkValue } = lib.registry;
    const invalid = { ...video, duration };
    assert.equal(checkValue('playlist-items', 'video', invalid), false);
    const p = { ...watched, duration };
    assert.equal(checkValue('video-history', 'p', p), false);
  }
});

test('playlists keep stable items and deterministic order', async () => {
  const lib = await fx.load();
  const [a, b] = await boot(lib, ['a', 'b']);
  const video = (id) => ({
    vid: id.repeat(32),
    href: `/watch.html#${id.repeat(32)}.token.key.`,
    name: id,
  });
  const add = (id) => ({ type: 'add', list: 'later', video: video(id) });
  await a.state.act('playlist-items', add('a1'));
  await b.state.act('playlist-items', add('a1'));
  await a.state.act('playlist-items', add('a2'));
  await b.state.act('playlist-items', add('a3'));
  await fx.converge([a, b], 4);
  const ids = (device) =>
    device.state.read('playlist-items')[0].entries.map((e) => e.vid);
  await read(a, 'playlist-items');
  await read(b, 'playlist-items');
  assert.deepEqual(ids(a), ids(b));
  assert.equal(new Set(ids(a)).size, 3);
  const first = (await read(a, 'playlist-items'))[0].entries[0].id;
  await a.state.act('playlist-items', {
    type: 'move',
    list: 'later',
    id: first,
    index: 2,
  });
  const second = (await read(b, 'playlist-items'))[0].entries[1].id;
  await b.state.act('playlist-items', {
    type: 'move',
    list: 'later',
    id: second,
    index: 0,
  });
  await fx.converge([a, b], 8);
  assert.deepEqual(ids(a), ids(b));
  assert.equal(ids(a).length, 3);
});

test('pins order is deterministic when two devices pin at once', async () => {
  const lib = await fx.load();
  const [a, b] = await boot(lib, ['a', 'b']);
  const pin = (key) => ({ type: 'pin', key, pinned: true });
  await a.state.act('sidebar-pins', pin('chat:one'));
  await b.state.act('sidebar-pins', pin('chat:two'));
  await fx.converge([a, b]);
  const keys = (d) => d.state.read('sidebar-pins').map((x) => x.key);
  assert.deepEqual(keys(a), keys(b));
  assert.equal(keys(a).length, 2);
  await a.state.act('sidebar-pins', {
    type: 'pin',
    key: 'chat:one',
    pinned: false,
  });
  await fx.converge([a, b]);
  await read(b, 'sidebar-pins');
  assert.deepEqual(keys(b), ['chat:two']);
});

test('device reset preserves portable values, synced reset sends', async () => {
  const lib = await fx.load();
  const [a, b] = await boot(lib, ['a', 'b']);
  await a.state.act('app-settings', {
    type: 'set',
    fields: { theme: 'light' },
  });
  await fx.converge([a, b]);
  const before = a.calls.mutate;
  await a.state.reset('app-settings', 'local');
  assert.equal(a.calls.mutate, before);
  assert.equal((await read(a, 'app-settings')).theme, 'light');
  assert.equal((await read(b, 'app-settings')).theme, 'light');
  await a.state.reset('app-settings', 'synced');
  await fx.converge([a, b]);
  assert.equal((await read(b, 'app-settings')).theme, 'dark');
});

test('the facade uses local storage before worker binding', async () => {
  const lib = await fx.load();
  const [a] = await boot(lib, ['a'], { enabled: false });
  assert.equal(a.state.mode(), 'local');
  await a.state.act('saved-messages', {
    type: 'put',
    key: 'general/m1',
    fields: { text: 'x' },
  });
  assert.equal(a.local.acts.length, 1);
  assert.equal((await read(a, 'saved-messages')).length, 1);
  assert.equal(a.calls.mutate, 0);
  assert.equal(a.calls.query, 0);
  assert.equal(a.calls.state, 0);
  a.gate(true);
  await a.state.start();
  assert.equal(a.state.mode(), 'replica');
});

test('subscriptions notify once per change and never leak', async () => {
  const lib = await fx.load();
  const [a, b] = await boot(lib, ['a', 'b']);
  const seen = [];
  const off = b.state.subscribe('app-settings', (view) =>
    seen.push(view.theme),
  );
  await fx.settle();
  const base = seen.length;
  await a.state.act('app-settings', {
    type: 'set',
    fields: { theme: 'light' },
  });
  await fx.converge([a, b]);
  assert.equal(seen.length - base, 1);
  await fx.converge([a, b]);
  assert.equal(seen.length - base, 1);
  const writes = b.calls.mutate;
  await b.state.refresh('app-settings');
  assert.equal(b.calls.mutate, writes);
  assert.equal(b.state.listenerCount(), 1);
  off();
  assert.equal(b.state.listenerCount(), 0);
  b.state.dispose();
  assert.equal(b.events.count(), 0);
});

test('invalid or device-only writes never leave the tab', async () => {
  const lib = await fx.load();
  const [a] = await boot(lib, ['a']);
  const act = (id, action) => a.state.act(id, action);
  await assert.rejects(act('ice', { type: 'set', fields: { a: 1 } }), {
    code: 'personal/category',
  });
  const device = { type: 'set', fields: { recordingTarget: 'folder' } };
  assert.deepEqual((await act('call-settings', device)).ops, []);
  assert.equal(a.calls.mutate, 0);
  const bad = { type: 'put', key: 'k', fields: { text: 'x'.repeat(5000) } };
  await assert.rejects(act('saved-messages', bad), { code: 'personal/field' });
});

test('a write is readable at once and queued writes stay visible', async () => {
  const lib = await fx.load();
  const [a] = await boot(lib, ['a']);
  await read(a, 'hidden');
  const put = (key) => ({
    type: 'put',
    key,
    fields: { kind: 'chats', id: key, at: 0 },
  });
  const first = a.state.act('hidden', put('one'));
  assert.deepEqual(
    a.state.read('hidden').map((item) => item.key),
    ['one'],
  );
  const second = a.state.act('hidden', put('two'));
  assert.deepEqual(
    a.state.read('hidden').map((item) => item.key),
    ['one', 'two'],
  );
  await Promise.all([first, second]);
  assert.deepEqual(
    a.state.read('hidden').map((item) => item.key),
    ['one', 'two'],
  );
  assert.equal(snapshotOf(a)['hidden:one'].on, true);
});

test('switching accounts retires queued private operations', async () => {
  const lib = await fx.load();
  const a = fx.createDevice(lib, 'a');
  const b = fx.createDevice(lib, 'b');
  const first = { state: 'ready', scope: 'personal:a', deviceId: 'a' };
  const second = { state: 'ready', scope: 'personal:b', deviceId: 'b' };
  a.api.state = async () => first;
  const mutate = a.api.mutate;
  const late = Promise.withResolvers();
  const entered = Promise.withResolvers();
  a.api.mutate = async (args) => {
    if (args.expected.scope === first.scope) {
      entered.resolve();
      await late.promise;
      return mutate(args);
    }
    return b.api.mutate(args);
  };
  await a.state.start();
  await a.state.refresh('profile');
  const change = (nick) =>
    a.state.act('profile', { type: 'set', fields: { nick } });
  const started = assert.rejects(change('started'), {
    code: 'personal/changed',
  });
  const queued = assert.rejects(change('queued'), {
    code: 'personal/changed',
  });
  await entered.promise;
  assert.equal(a.state.read('profile').nick, 'queued');
  a.api.query = b.api.query;
  a.events.emit('personal/state', second);
  assert.equal(a.state.read('profile').nick, '');
  late.resolve();
  await Promise.all([started, queued]);
  await change('after switch');
  assert.equal(b.replica.get('profile:main').nick, 'after switch');
  assert.equal(b.calls.mutate, 1);
  assert.equal(a.replica.get('profile:main').nick, 'started');
  a.state.dispose();
});

test('a failed write is rolled back from the view', async () => {
  const lib = await fx.load();
  const [a] = await boot(lib, ['a']);
  await read(a, 'hidden');
  const mutate = a.api.mutate;
  a.api.mutate = async () => {
    throw new Error('personal/denied');
  };
  const fields = { kind: 'chats', id: 'x', at: 0 };
  const pending = a.state.act('hidden', { type: 'put', key: 'x', fields });
  assert.equal(a.state.read('hidden').length, 1);
  await assert.rejects(pending, { message: 'personal/denied' });
  assert.equal(a.state.read('hidden').length, 0);
  a.api.mutate = mutate;
});

test('large categories load by page', async () => {
  const lib = await fx.load();
  const [a] = await boot(lib, ['a']);
  for (let i = 0; i < 1300; i++) {
    const fields = { on: true, key: `chats:${i}`, kind: 'chats', id: `${i}` };
    a.replica.assign('hidden', `hidden:chats:${i}`, fields);
  }
  const before = a.calls.query;
  assert.equal((await read(a, 'hidden')).length, 1300);
  assert.equal(a.calls.query - before, 3);
});

const SAVED = 'saved-messages';

const savedOf = (lib, i, at = i + 1) => {
  const key = `general/m${i}`;
  const target = lib.merge.targetOf(SAVED, key);
  const fields = { on: true, key, chat: 'general', id: `m${i}`, at };
  return { key, target, fields };
};

const fill = (lib, device, count) => {
  for (let i = 0; i < count; i++) {
    const { target, fields } = savedOf(lib, i);
    device.replica.assign(SAVED, target, fields);
  }
};

const keysOf = (view) => view.map(({ key }) => key);

const isOn = (value) => value?.on === true;

const change = async (lib, device, i, fields) => {
  const { target } = savedOf(lib, i);
  device.replica.assign(SAVED, target, fields);
  device.announce([target]);
  await device.state.refresh(SAVED);
};

test('a change reads only its records and keeps the order', async () => {
  const lib = await fx.load();
  const [a] = await boot(lib, ['a']);
  fill(lib, a, 600);
  const view = await read(a, SAVED);
  assert.equal(view.length, 256);
  assert.deepEqual(keysOf(view).slice(0, 2), ['general/m599', 'general/m598']);
  assert.equal(a.state.hasMore(SAVED), true);
  const before = a.calls.query;
  await change(lib, a, 10, { at: 1000 });
  await change(lib, a, 599, { on: false });
  await change(lib, a, 20, { text: 'old, beyond the page' });
  assert.equal(a.calls.query - before, 3);
  const next = a.state.read(SAVED);
  assert.deepEqual(keysOf(next).slice(0, 2), ['general/m10', 'general/m598']);
  assert.equal(next.length, 256);
  assert.equal(keysOf(next).includes('general/m20'), false);
  assert.equal(await a.state.more(SAVED), true);
  assert.equal(await a.state.more(SAVED), false);
  const all = a.state.read(SAVED);
  assert.equal(all.length, 599);
  const old = all.find(({ key }) => key === 'general/m20');
  assert.equal(old.text, 'old, beyond the page');
  const ats = all.map(({ at }) => at);
  assert.deepEqual(
    ats,
    [...ats].sort((x, y) => y - x),
  );
});

test('a deletion from another device leaves the view', async () => {
  const lib = await fx.load();
  const [a, b] = await boot(lib, ['a', 'b']);
  for (const device of [a, b]) fill(lib, device, 3);
  assert.deepEqual(keysOf(await read(a, SAVED)), [
    'general/m2',
    'general/m1',
    'general/m0',
  ]);
  await b.state.act(SAVED, { type: 'remove', key: 'general/m1' });
  fx.deliver(b, a);
  await a.state.refresh(SAVED);
  assert.deepEqual(keysOf(a.state.read(SAVED)), ['general/m2', 'general/m0']);
  assert.equal(isOn(a.state.lookup(SAVED, 'general/m1')), false);
});

test('a change during the first load is not lost', async () => {
  const lib = await fx.load();
  const [a] = await boot(lib, ['a']);
  fill(lib, a, 3);
  const query = a.api.query;
  let release = null;
  a.api.query = async (args) => {
    const page = await query(args);
    if (args.targets) return page;
    await new Promise((resolve) => {
      release = resolve;
    });
    return page;
  };
  const loading = a.state.refresh(SAVED);
  await fx.settle();
  const { target, fields } = savedOf(lib, 3);
  a.replica.assign(SAVED, target, fields);
  a.announce([target]);
  release();
  await loading;
  a.api.query = query;
  await a.state.refresh(SAVED);
  assert.deepEqual(keysOf(a.state.read(SAVED)).slice(0, 2), [
    'general/m3',
    'general/m2',
  ]);
});

test('a missed event loads again what the tab holds', async () => {
  const lib = await fx.load();
  const [a] = await boot(lib, ['a']);
  fill(lib, a, 300);
  await read(a, SAVED);
  await a.state.more(SAVED);
  const { target, fields } = savedOf(lib, 300);
  a.replica.assign(SAVED, target, fields);
  a.counter.seq++;
  const other = savedOf(lib, 5);
  a.replica.assign(SAVED, other.target, { on: false });
  a.announce([other.target]);
  await a.state.refresh(SAVED);
  const view = a.state.read(SAVED);
  assert.equal(view[0].key, 'general/m300');
  assert.equal(view.length, 300);
  assert.equal(keysOf(view).includes('general/m5'), false);
  a.counter.stream = 'restarted';
  a.counter.seq = 1;
  a.replica.assign(SAVED, other.target, { on: true });
  a.events.emit('personal/changed', { ids: [], ...a.counter });
  await a.state.refresh(SAVED);
  assert.equal(a.state.read(SAVED).length, 301);
});

test('a reset in between drops the old account load', async () => {
  const lib = await fx.load();
  const [a] = await boot(lib, ['a']);
  fill(lib, a, 3);
  const query = a.api.query;
  let release = null;
  a.api.query = async (args) => {
    const page = await query(args);
    await new Promise((resolve) => {
      release = resolve;
    });
    return page;
  };
  const loading = a.state.refresh(SAVED);
  await fx.settle();
  const next = { state: 'ready', scope: 'personal:other', deviceId: 'a' };
  a.events.emit('personal/state', { ...next, ...a.counter });
  a.api.query = query;
  release();
  await assert.rejects(loading, { code: 'personal/changed' });
  await a.state.refresh(SAVED);
  assert.equal(a.state.read(SAVED).length, 3);
});

test('a key is found beyond the loaded page', async () => {
  const lib = await fx.load();
  const [a] = await boot(lib, ['a']);
  fill(lib, a, 300);
  await read(a, SAVED);
  assert.equal(a.state.lookup(SAVED, 'general/m299').on, true);
  const before = a.calls.query;
  assert.equal(a.state.lookup(SAVED, 'general/m1'), undefined);
  assert.equal((await a.state.find(SAVED, 'general/m1')).on, true);
  assert.equal(await a.state.find(SAVED, 'general/none'), null);
  await a.state.find(SAVED, 'general/m1');
  assert.equal(a.calls.query - before, 2);
  await a.state.act(SAVED, { type: 'remove', key: 'general/m1' });
  assert.equal(isOn(a.state.lookup(SAVED, 'general/m1')), false);
});

test('a failed read is tried again and the next event reloads', async () => {
  const lib = await fx.load();
  const tasks = [];
  const timers = { set: (task) => tasks.push(task), clear: () => {} };
  const [a] = await boot(lib, ['a'], { timers });
  fill(lib, a, 3);
  await read(a, SAVED);
  const query = a.api.query;
  let failures = 0;
  a.api.query = async (args) => {
    if (args.targets && failures > 0) {
      failures--;
      throw new Error('personal/unavailable');
    }
    return query(args);
  };
  const textOf = (i) =>
    a.state.read(SAVED).find(({ key }) => key === `general/m${i}`).text;
  failures = 1;
  await change(lib, a, 1, { text: 'first' });
  assert.equal(textOf(1), undefined);
  assert.equal(tasks.length, 1);
  tasks.shift()();
  await a.state.refresh(SAVED);
  assert.equal(textOf(1), 'first');
  failures = 1;
  await change(lib, a, 0, { text: 'second' });
  assert.equal(textOf(0), undefined);
  await change(lib, a, 2, { text: 'third' });
  assert.equal(textOf(0), 'second');
  assert.equal(textOf(2), 'third');
  const before = a.calls.query;
  tasks.shift()();
  await a.state.refresh(SAVED);
  assert.equal(a.calls.query, before);
});
