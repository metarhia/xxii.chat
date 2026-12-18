'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');
const kit = require('./fixtures/multi-device/pairing-kit.js');

const { ORIGIN, launch, startCallServer, untilLoaded, waitHref } = harness;
const { READY, PERSONAL_READY, click, linkByUrl, noteId, note, seen } = kit;
const { userOf } = kit;

const REGISTER = `const options = { type: 'module', updateViaCache: 'none' };
  await navigator.serviceWorker.register('/worker.js', options);
  const registration = await navigator.serviceWorker.ready;
  return registration.active.scriptURL;`;

const devicesAre = (count) =>
  `return (await app.api.identity.membership()).devices.length === ${count};`;

const link = async (admin, b, before, count) => {
  await admin.wait(READY, 60000);
  await admin.wait(PERSONAL_READY, 60000);
  const joiner = await linkByUrl(admin, b, before.userId);
  await admin.wait(devicesAre(count), 60000);
  await admin.wait(`return (await app.api.link.state()).flow?.status ===
    'ready';`);
  await admin.run(click('[data-act="close"]'));
  await admin.wait(`return (await app.api.link.state()).flow === null;`);
  return { admin, joiner };
};

const keyNumber = `const own = await app.identity.identity();
  const args = { userId: own.userId, head: '', seq: 0 };
  return (await app.api.accounts.state(args)).number;`;

const unseen = (side, target) =>
  side.run(`const read = await app.api.personal.query({
    entity: 'saved-messages', target: ${JSON.stringify(noteId(target))} });
  return read.items[0]?.value?.text ?? null;`);

const installation = async (t, browser) => {
  const browserContextId = await harness.newContext(t, browser);
  const open = async (url) => {
    const { sessionId } = await harness.openTab(browser, browserContextId);
    await browser.request('Page.navigate', { url }, sessionId);
    await waitHref(browser, sessionId, ORIGIN);
    await untilLoaded(browser, sessionId);
    return sessionId;
  };
  const make = (tab) => ({
    tab,
    run: (body) => harness.run(browser, tab, body),
    wait: (body, ms = 30000) => harness.wait(browser, tab, body, ms),
  });
  const probe = make(await open(`${ORIGIN}/icon.svg`));
  await browser.evaluate(probe.tab, `(async () => {${REGISTER}})()`);
  return { open: async (url) => make(await open(url)), probe };
};

const delay = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const goOffline = async (browser, installed, side) => {
  await side.run(`const found =
    await navigator.serviceWorker.getRegistrations();
    await Promise.all(found.map((item) => item.unregister()));
    return found.length;`);
  const tabs = [side.tab, installed.probe.tab];
  for (const tab of tabs) {
    await browser.request('Page.close', {}, tab).catch(() => undefined);
  }
  await delay(4000);
};

test(
  'a device offline learns an admission and a revoked one is cut off',
  { timeout: 880000 },
  async (t) => {
    await startCallServer(t, { XXII_PERSIST_PRIVATE_CIPHERTEXT: '0' });
    const browser = await launch(t, []);
    const a = await installation(t, browser);
    const b = await installation(t, browser);
    const c = await installation(t, browser);
    const probe = await a.open(`${ORIGIN}/`);
    await probe.wait(READY, 60000);
    const before = await userOf(probe);
    const first = await link(probe, b, before, 2);
    await first.joiner.wait(PERSONAL_READY, 90000);
    const second = await userOf(first.joiner);
    await note(first.admin, 'n1', 'before the third device');
    await first.joiner.wait(seen('n1', 'before the third device'), 90000);

    await goOffline(browser, b, first.joiner);
    await note(first.admin, 'n2', 'while the second device is away');
    const third = await link(first.admin, c, before, 3);

    await t.test('the new device receives the whole history', async () => {
      await third.joiner.wait(PERSONAL_READY, 90000);
      await third.joiner.wait(seen('n1', 'before the third device'), 90000);
      await third.joiner.wait(
        seen('n2', 'while the second device is away'),
        90000,
      );
    });

    const icon = await b.open(`${ORIGIN}/icon.svg`);
    await browser.evaluate(icon.tab, `(async () => {${REGISTER}})()`);
    await delay(1000);
    const back = await b.open(`${ORIGIN}/`);
    await back.wait(READY, 90000);

    await t.test('the returning device learns the admission', async () => {
      await back.wait(devicesAre(3), 90000);
      await back.wait(PERSONAL_READY, 90000);
      await back.wait(seen('n2', 'while the second device is away'), 90000);
    });

    await t.test('a revoked device stops receiving new records', async () => {
      const number = await first.admin.run(keyNumber);
      const revoked = await first.admin.run(`return app.api.link.revoke({
        deviceId: '${second.deviceId}', reason: 'lost' });`);
      assert.equal(typeof revoked.eventId, 'string');
      assert.notEqual(revoked.eventId, '');
      await first.admin.wait(devicesAre(2), 60000);
      await third.joiner.wait(devicesAre(2), 90000);
      await note(first.admin, 'n3', 'after the revocation');
      await third.joiner.wait(seen('n3', 'after the revocation'), 90000);
      await delay(5000);
      assert.equal(await unseen(back, 'n3'), null);
      const after = await first.admin.run(keyNumber);
      assert.ok(after > number, `${number} ${after}`);
    });
  },
);
