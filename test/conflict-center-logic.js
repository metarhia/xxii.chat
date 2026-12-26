'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../application/static/conflict-center.js');

const until = async (check) => {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((resolve) => void setTimeout(resolve, 10));
  }
  throw new Error('Timed out');
};

const setup = async (outcomes = []) => {
  const { createConflictCenter } = await load();
  const state = { key: 'k1', resolved: [], shown: [] };
  const unit = {
    list: async () => ({
      items: [{ id: 'a', key: state.key, kept: false }],
      cursor: null,
    }),
    describe: async () => ({ conflict: { key: state.key, entity: 'doc' } }),
    resolve: async (request) => {
      state.resolved.push(request);
      return outcomes.shift() ?? {};
    },
  };
  const dialog = new EventTarget();
  Object.assign(dialog, {
    show: (found, note) => state.shown.push([found.conflict.key, note]),
    close() {},
  });
  const center = createConflictCenter({
    unit,
    createDialog: () => dialog,
    preferences: { setItem() {} },
    report: (error) => {
      throw error;
    },
  });
  await center.check();
  await until(() => state.shown.length === 1);
  const choose = (detail) =>
    dialog.dispatchEvent(new CustomEvent('xxii-conflict-choice', { detail }));
  return { state, dialog, center, choose };
};

test('a choice for one conflict is not sent for a newer one', async () => {
  const { state, choose } = await setup();
  state.key = 'k2';
  choose({ strategy: 'manual', value: { text: 'mine' } });
  await until(() => state.shown.length === 2);
  assert.deepEqual(state.resolved, []);
  assert.deepEqual(state.shown[1], [
    'k2',
    'The conflict changed. Review it again.',
  ]);
});

test('the key the user saw is the key that is sent', async () => {
  const { state, choose } = await setup();
  choose({ strategy: 'prefer-local' });
  await until(() => state.resolved.length === 1);
  assert.equal(state.resolved[0].key, 'k1');
  assert.equal(state.resolved[0].id, 'a');
});

test('a server refusal of a changed conflict presents it again', async () => {
  const changed = { error: { code: 'ECONFLICT', message: 'x', changed: true } };
  const { state, choose } = await setup([changed]);
  choose({ strategy: 'prefer-remote' });
  await until(() => state.shown.length === 2);
  assert.equal(state.resolved.length, 1);
  assert.equal(state.shown[1][1], 'The conflict changed. Review it again.');
});

test('a change during a failed check is shown at once', async () => {
  const { createConflictCenter } = await load();
  const reading = Promise.withResolvers();
  const reports = [];
  const shown = [];
  const item = { id: 'a', key: 'k1', kept: false };
  const answers = [reading.promise, { items: [item], cursor: null }];
  const center = createConflictCenter({
    unit: {
      list: async () => answers.shift(),
      describe: async () => ({ conflict: { key: 'k1', entity: 'doc' } }),
    },
    createDialog: () =>
      Object.assign(new EventTarget(), {
        show: (found) => shown.push(found.conflict.key),
        close() {},
      }),
    preferences: { setItem() {} },
    report: (error) => reports.push(error.message),
  });
  const checked = center.check();
  await until(() => answers.length === 1);
  center.check();
  reading.reject(new Error('Storage is locked'));
  await checked;
  assert.deepEqual(reports, ['Storage is locked']);
  assert.deepEqual(shown, ['k1']);
});
