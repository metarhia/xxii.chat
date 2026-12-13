'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../application/static/conflict-center.js');

const makeEvents = () => {
  const listeners = [];
  return {
    listeners,
    on: (name, listener) => {
      if (name === 'changed') listeners.push(listener);
    },
    emit: (detail) => listeners.forEach((listener) => listener(detail)),
  };
};

const unitOf = (items, events) => ({
  ...events,
  list: async () => ({ items, cursor: null }),
  describe: async (input) => ({
    conflict: { key: 'k', entity: 'doc' },
    ...input,
  }),
  resolve: async () => ({}),
});

const dialog = () => {
  const shown = [];
  const target = new EventTarget();
  Object.assign(target, {
    show: (found) => shown.push(found.id),
    close() {},
    shown,
  });
  return target;
};

const until = async (check) => {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((resolve) => void setTimeout(resolve, 10));
  }
  throw new Error('Timed out');
};

test('recovery with conflicts reviews them and reports the count', async () => {
  const { bindConflicts } = await load();
  const events = makeEvents();
  const items = [
    { id: 'a', key: 'k', kept: false },
    { id: 'b', key: 'k', kept: true },
    { id: 'c', key: 'k', kept: false },
  ];
  const made = dialog();
  const counts = [];
  const metacom = {
    api: { conflicts: unitOf(items, events) },
    on() {},
  };
  const center = bindConflicts(metacom, {
    createDialog: () => made,
    onRecovered: (count) => counts.push(count),
    preferences: { setItem() {} },
  });
  await until(() => made.shown.length === 1);
  made.dispatchEvent(new CustomEvent('xxii-conflict-later'));
  await until(() => made.shown.length === 2);
  events.emit({ recovered: ['a', 'c'] });
  await until(() => counts.length === 1);
  assert.deepEqual(counts, [2]);
  assert.ok(made.shown.length >= 3);
  events.emit({ recovered: [] });
  events.emit();
  await center.check();
  assert.deepEqual(counts, [2]);
  center.close();
});

test('recovery without conflicts reports nothing', async () => {
  const { bindConflicts } = await load();
  const events = makeEvents();
  const counts = [];
  const metacom = { api: { conflicts: unitOf([], events) }, on() {} };
  bindConflicts(metacom, {
    createDialog: dialog,
    onRecovered: (count) => counts.push(count),
    preferences: { setItem() {} },
  });
  events.emit({ recovered: ['x'] });
  await new Promise((resolve) => void setTimeout(resolve, 50));
  assert.deepEqual(counts, []);
});
