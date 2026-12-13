'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../application/static/stale-notice.js');

const HOUR = 60 * 60 * 1000;
const ABSENCE = 'This device was away longer than 30 days';
const HORIZON = `This device missed the server's recent-change window`;
const RECONCILING = 'Local changes are being reconciled';

const stale = (reason = 'absence', unsent = false) => ({
  reason,
  since: 1,
  unsent,
});

const setup = async () => {
  const { createStaleAnnouncer } = await load();
  const calls = [];
  const clock = { now: 1000 };
  const announcer = createStaleAnnouncer({
    show: (text) => calls.push(['show', text]),
    hide: () => calls.push(['hide']),
    now: () => clock.now,
  });
  return { announcer, calls, clock };
};

test('the notice is pinned once and stays until recovery', async () => {
  const { announcer, calls, clock } = await setup();
  announcer.update(stale());
  announcer.update(stale());
  clock.now += 10 * HOUR;
  announcer.update(stale());
  assert.deepEqual(calls, [['show', ABSENCE]]);
  announcer.update(null);
  assert.deepEqual(calls, [['show', ABSENCE], ['hide']]);
});

test('unsent work changes the pinned text in the same episode', async () => {
  const { announcer, calls } = await setup();
  announcer.update(stale());
  announcer.update(stale('absence', true));
  announcer.update(stale('absence', true));
  assert.deepEqual(calls, [
    ['show', ABSENCE],
    ['show', `${ABSENCE}. ${RECONCILING}`],
  ]);
});

test('repeated stale cycles within an hour show one notice', async () => {
  const { announcer, calls, clock } = await setup();
  for (let cycle = 0; cycle < 5; cycle++) {
    announcer.update(stale());
    clock.now += 60 * 1000;
    announcer.update(null);
    clock.now += 60 * 1000;
  }
  assert.deepEqual(calls, [['show', ABSENCE], ['hide']]);
});

test('the notice returns an hour after recovery', async () => {
  const { announcer, calls, clock } = await setup();
  announcer.update(stale());
  announcer.update(null);
  clock.now += HOUR - 1;
  announcer.update(stale());
  announcer.update(null);
  assert.equal(calls.filter(([name]) => name === 'show').length, 1);
  clock.now += HOUR;
  announcer.update(stale());
  assert.equal(calls.filter(([name]) => name === 'show').length, 2);
});

test('a dismissed notice stays away for the episode and an hour', async () => {
  const { announcer, calls, clock } = await setup();
  announcer.update(stale());
  announcer.dismiss();
  announcer.dismiss();
  announcer.update(stale('absence', true));
  assert.deepEqual(calls, [['show', ABSENCE], ['hide']]);
  announcer.update(null);
  clock.now += HOUR - 1;
  announcer.update(stale());
  assert.equal(calls.filter(([name]) => name === 'show').length, 1);
  announcer.update(null);
  clock.now += HOUR + 1;
  announcer.update(stale());
  assert.equal(calls.filter(([name]) => name === 'show').length, 2);
});

test('another reason is announced on its own', async () => {
  const { announcer, calls } = await setup();
  announcer.update(stale());
  announcer.update(null);
  announcer.update(stale('horizon'));
  assert.deepEqual(calls, [['show', ABSENCE], ['hide'], ['show', HORIZON]]);
  announcer.update(stale('absence'));
  assert.deepEqual(calls.slice(-1), [['hide']]);
});
