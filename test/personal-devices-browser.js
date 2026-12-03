'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');
const kit = require('./fixtures/multi-device/pairing-kit.js');

const { ORIGIN, launch, startCallServer, untilLoaded, waitHref } = harness;
const { READY, DIALOG, click } = kit;
const { approve, isUser, isUpstream, userOf } = kit;

const PERSONAL_READY = `const state = await app.api.personal.state();
  return state.state === 'ready' && state.keys.keys > 0;`;

const REGISTER = `const options = { type: 'module', updateViaCache: 'none' };
  await navigator.serviceWorker.register('/worker.js', options);
  const registration = await navigator.serviceWorker.ready;
  return registration.active.scriptURL;`;

const devicesAre = (count) =>
  `return (await app.api.identity.membership()).devices.length === ${count};`;

const link = async (admin, b, before, count) => {
  await admin.wait(READY, 60000);
  await admin.wait(PERSONAL_READY, 60000);
  await admin.run(`app.openPairing('link'); return true;`);
  await admin.run(click('[data-act="invite-link"]'));
  await admin.wait(`return ${DIALOG}.querySelector('[data-p="link"]')
    ?.value.includes('#pair=');`);
  const text = await admin.run(
    `return ${DIALOG}.querySelector('[data-p="link"]').value;`,
  );
  const joiner = await b.open(text);
  await joiner.wait(READY, 60000);
  await joiner.wait(`return ${DIALOG}?.isOpen === true;`);
  await joiner.run(`
    ${DIALOG}.querySelector('input[value="replace"]').click();
    return true;`);
  await joiner.run(click('[data-act="join"]'));
  await approve(joiner, admin);
  await approve(admin, joiner);
  await joiner.wait(isUser(before.userId), 60000);
  await joiner.wait(isUpstream(before.userId), 60000);
  await admin.wait(devicesAre(count), 60000);
  await admin.wait(`return (await app.api.link.state()).flow?.status ===
    'ready';`);
  await admin.run(click('[data-act="dismiss"]'));
  await admin.wait(`return (await app.api.link.state()).flow === null;`);
  return { admin, joiner };
};

const idOf = (target) => `saved-messages:${target}`;

const note = (side, target, text) =>
  side.run(`return app.api.personal.mutate({
    entity: 'saved-messages', target: ${JSON.stringify(idOf(target))},
    fields: { on: true, key: ${JSON.stringify(target)},
      text: ${JSON.stringify(text)} } });`);

const seen = (target, text) =>
  `const read = await app.api.personal.query({
    target: ${JSON.stringify(idOf(target))} });
  return read.items[0]?.value?.text === ${JSON.stringify(text)};`;

const unseen = (side, target) =>
  side.run(`const read = await app.api.personal.query({
    target: ${JSON.stringify(idOf(target))} });
  return read.items[0]?.value?.text ?? null;`);

const installation = async (t, browser) => {
  const created = await browser.request('Target.createBrowserContext');
  const { browserContextId } = created;
  t.after(() =>
    browser
      .request('Target.disposeBrowserContext', { browserContextId })
      .catch(() => undefined),
  );
  const open = async (url) => {
    const blank = { url: 'about:blank', browserContextId };
    const { targetId } = await browser.request('Target.createTarget', blank);
    const attach = { targetId, flatten: true };
    const found = await browser.request('Target.attachToTarget', attach);
    const { sessionId } = found;
    await browser.request('Runtime.enable', {}, sessionId);
    await browser.request('Page.enable', {}, sessionId);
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

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
      const epoch = await first.admin.run(
        `return (await app.api.personal.state()).keys.epoch;`,
      );
      const revoked = await first.admin.run(`return app.api.link.revoke({
        deviceId: '${second.deviceId}', reason: 'lost' });`);
      assert.equal(revoked.status, 'accepted');
      await first.admin.wait(devicesAre(2), 60000);
      await third.joiner.wait(devicesAre(2), 90000);
      await note(first.admin, 'n3', 'after the revocation');
      await third.joiner.wait(seen('n3', 'after the revocation'), 90000);
      await delay(5000);
      assert.equal(await unseen(back, 'n3'), null);
      const after = await first.admin.run(
        `return (await app.api.personal.state()).keys.epoch;`,
      );
      assert.ok(after > epoch, `${epoch} ${after}`);
    });
  },
);
