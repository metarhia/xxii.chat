'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const harness = require('./harness.js');

const { ORIGIN, launch } = harness;

const STALE = { reason: 'absence', since: 1, unsent: false };
const AWAY = 'This device was away longer than 30 days';
const RECONCILING = 'Local changes are being reconciled';

test('a stale device is told so outside Settings', async (t) => {
  await harness.startCallServer(t, { XXII_HOSTED: 'hosted:chat:general' });
  const browser = await launch(t);
  const created = await browser.request('Target.createTarget', {
    url: `${ORIGIN}/`,
  });
  const attach = { targetId: created.targetId, flatten: true };
  const target = await browser.request('Target.attachToTarget', attach);
  const { sessionId: session } = target;
  await browser.request('Runtime.enable', {}, session);
  await browser.request('Page.enable', {}, session);
  await harness.untilLoaded(browser, session);
  const run = (body) => harness.run(browser, session, body);
  const wait = (body) => harness.wait(browser, session, body, 30000);
  await wait('return Boolean(app.replica?.get("general") && app.synced);');

  const publish = (stale) =>
    run(`const state = await app.api.uplink.state();
      const stale = ${JSON.stringify(stale)};
      app.api.uplink.emit('changed', { ...state, stale });
      return true;`);
  const pinned = () =>
    run(`const node = document.querySelector('#pinned-toast');
      return [node.classList.contains('hidden'),
        node.querySelector('#pinned-text').textContent,
        node.className, getComputedStyle(node).borderTopWidth];`);
  const toast = () =>
    run(`const node = document.querySelector('#notification');
      return [node.classList.contains('hidden'), node.textContent];`);
  const pause = (ms) => new Promise((resolve) => void setTimeout(resolve, ms));

  await t.test('the notice is pinned and outlasts a toast', async () => {
    await publish(STALE);
    await wait(`return !document.querySelector('#pinned-toast')
      .classList.contains('hidden');`);
    const [hidden, text, className, border] = await pinned();
    assert.equal(hidden, false);
    assert.equal(text, AWAY);
    assert.match(className, /warning/);
    assert.equal(border, '0px');
    await run(`app.config.notificationTimeout = 300; return true;`);
    await pause(1500);
    assert.equal((await pinned())[0], false);
  });

  await t.test('unsent work is added to the notice', async () => {
    await publish({ ...STALE, unsent: true });
    await wait(`return document.querySelector('#pinned-text').textContent
      === ${JSON.stringify(`${AWAY}. ${RECONCILING}`)};`);
  });

  await t.test('Settings keeps the persistent row', async () => {
    const row = await run(`return document.querySelector('#stale-node')
      ?.textContent ?? '';`);
    assert.equal(row, `${AWAY}. ${RECONCILING}`);
  });

  await t.test('dismissing hides it for the rest of the episode', async () => {
    await run(`document.querySelector('#pinned-btn').click(); return true;`);
    assert.equal((await pinned())[0], true);
    await publish({ ...STALE, unsent: false });
    await publish({ ...STALE, unsent: true });
    assert.equal((await pinned())[0], true);
    const row = await run(`return document.querySelector('#stale-node')
      ?.textContent ?? '';`);
    assert.equal(row, `${AWAY}. ${RECONCILING}`);
  });

  await t.test(
    'recovery clears the row and keeps the notice quiet',
    async () => {
      await publish(null);
      const row = await run(`return document.querySelector('#stale-node')
      ?.textContent ?? '';`);
      assert.equal(row, '');
      await publish(STALE);
      await publish(null);
      await publish(STALE);
      assert.equal((await pinned())[0], true);
      const shown = await run(`return document.querySelector('#stale-node')
      ?.textContent ?? '';`);
      assert.equal(shown, AWAY);
      await publish(null);
    },
  );

  await t.test(
    'another reason is announced and cleared on recovery',
    async () => {
      await publish({ ...STALE, reason: 'horizon', since: 2 });
      await wait(`return document.querySelector('#pinned-text').textContent
      .startsWith('This device missed');`);
      assert.equal((await pinned())[0], false);
      await publish(null);
      assert.equal((await pinned())[0], true);
    },
  );

  await t.test('recovered conflicts are reviewed and announced', async () => {
    await publish(null);
    await run('app.conflictsRecovered(2); return true;');
    const [hidden, text] = await toast();
    assert.equal(hidden, false);
    assert.equal(text, '2 conflicts need review');
    await run('app.conflictsRecovered(1); return true;');
    assert.equal((await toast())[1], '1 conflict needs review');
  });
});
