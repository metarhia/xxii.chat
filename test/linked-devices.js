'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');
const kit = require('./fixtures/multi-device/pairing-kit.js');

const { ORIGIN, launch, startCallServer } = harness;
const { PEERS, READY, DIALOG, installation, click } = kit;
const { approve, isUser, isUpstream, userOf } = kit;

const PERSONAL_READY = `const state = await app.api.personal.state();
  return state.state === 'ready' && state.keys.keys > 0;`;
const PAGE = `document.querySelector('xxii-settings-devices')`;
const rowOf = (id) => `${PAGE}.querySelector('[data-device="${id}"]')`;
const actOf = (id, act) =>
  `${PAGE}.querySelector('button[data-act="${act}"][data-device="${id}"]')`;
const devicesAre = (count) =>
  `return (await app.identity.membership()).devices.length === ${count};`;
const part = (name) => `${PAGE}.querySelector('[data-part="${name}"]')`;
const act = (name) => `${PAGE}.querySelector('[data-act="${name}"]')`;
const selectOf = (id) => `${PAGE}.querySelector('select[data-device="${id}"]')`;
const SHOWN = `return ${PAGE} && !${PAGE}.hidden && ${PAGE}.isConnected;`;

const link = async (a, b, before) => {
  const admin = await a.open(`${ORIGIN}/`);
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
  await admin.wait(devicesAre(2), 60000);
  return { admin, joiner };
};

const pressReal = async (
  browser,
  side,
  key,
  code,
  windowsVirtualKeyCode,
  text,
) => {
  for (const type of ['keyDown', 'keyUp']) {
    const event = { type, key, code, windowsVirtualKeyCode };
    if (type === 'keyDown' && text) event.text = text;
    await browser.request('Input.dispatchKeyEvent', event, side.tab);
  }
};

const confirm = (side) =>
  side.run(`const node = document.querySelector('xxii-confirm .confirm-action');
    if (!node) throw new Error('no confirmation');
    node.click(); return true;`);

test('Linked devices appears after worker startup', async (t) => {
  await startCallServer(t);
  const browser = await launch(t, []);
  const device = await installation(t, browser, PEERS[0]);
  const page = await device.open(
    `${ORIGIN}/`,
    `
    const service = navigator.serviceWorker;
    const ready = service.ready;
    globalThis.finishSettingsStartup = Promise.withResolvers();
    Object.defineProperty(service, 'ready', {
      value: ready.then(async (registration) => {
        await globalThis.finishSettingsStartup.promise;
        return registration;
      }),
    });
  `,
  );
  const nav = `document.querySelector('button[data-section="devices"]')`;
  await page.run(`
    document.querySelector('#settings-btn').click();
    return true;`);
  await page.wait(`return app.settings.isOpen && app.api === null;`);
  const before = await page.run(`return getComputedStyle(${nav}).display;`);
  await page.run(`globalThis.finishSettingsStartup.resolve(); return true;`);
  await page.wait(READY, 60000);
  const after = await page.run(`
    const button = ${nav};
    const visible = !button.hidden && button.getClientRects().length > 0;
    if (visible) button.click();
    return visible;`);
  assert.deepEqual({ before, after }, { before: 'none', after: true });
  await page.wait(SHOWN);
});

test(
  'linked devices page: admin manages a second device',
  { timeout: 880000 },
  async (t) => {
    await startCallServer(t);
    const browser = await launch(t, []);
    const a = await installation(t, browser, PEERS[0]);
    const b = await installation(t, browser, PEERS[1]);
    const probe = await a.open(`${ORIGIN}/`);
    await probe.wait(READY, 60000);
    const before = await userOf(probe);
    const { admin, joiner } = await link(a, b, before);
    await joiner.wait(PERSONAL_READY, 90000);
    const second = await userOf(joiner);
    await admin.run(`${DIALOG}.close(); return true;`);
    await admin.run(`app.openSettings('devices'); return true;`);
    await admin.wait(SHOWN, 30000);

    await t.test('the admin sees both devices and the warning', async () => {
      await admin.wait(
        `return ${PAGE}.querySelectorAll('[data-device]').length >= 2;`,
        30000,
      );
      const found = await admin.run(`
        const rows = [...${PAGE}.querySelectorAll('.row[data-device]')];
        return { count: rows.length,
          warning: Boolean(${part('recovery-warning')}),
          navVisible: !document.querySelector(
            '[data-section="devices"]').hidden,
          text: rows.map((row) => row.textContent) };`);
      assert.equal(found.count, 2);
      assert.equal(found.warning, true);
      assert.equal(found.navVisible, true);
      assert.ok(found.text.some((text) => text.includes('this device')));
      assert.ok(
        found.text.some((text) => text.includes('manages the account')),
      );
    });

    await t.test('keyboard only: rename the second device', async () => {
      await browser.request('Page.bringToFront', {}, admin.tab);
      const focused = await admin.run(`
        const button = ${actOf(second.deviceId, 'rename')};
        button.focus();
        return { active: document.activeElement === button,
          rect: button.getBoundingClientRect().toJSON(),
          pane: document.querySelector('xxii-settings').dataset.pane,
          w: innerWidth, view: app.viewName,
          hidden: ${PAGE}.hidden, focus: document.hasFocus() };`);
      assert.equal(focused.active, true, JSON.stringify(focused));
      await pressReal(browser, admin, 'Enter', 'Enter', 13, '\r');
      await admin.wait(
        `return document.activeElement?.dataset.p === 'name';`,
        10000,
      );
      await browser.request(
        'Input.insertText',
        { text: 'Kitchen tablet' },
        admin.tab,
      );
      await pressReal(browser, admin, 'Enter', 'Enter', 13, '\r');
      await admin.wait(
        `return ${rowOf(second.deviceId)}?.textContent
          .includes('Kitchen tablet');`,
        30000,
      );
      const row = await admin.run(
        `return ${rowOf(second.deviceId)}.textContent;`,
      );
      assert.match(row, /Registered as/);
      await admin.wait(
        `const read = await app.api.personal.query({ entity: 'device-labels' });
        return read.items.length === 1;`,
      );
    });

    await t.test(
      'the admin changes the second preset after confirming',
      async () => {
        await admin.run(`
        const select = ${selectOf(second.deviceId)};
        select.value = 'storage'; return true;`);
        await admin.run(`await app.devicesController.refresh(); return true;`);
        await admin.run(
          `${actOf(second.deviceId, 'permissions')}.click(); return true;`,
        );
        await admin.wait(`return Boolean(document.querySelector(
        'xxii-confirm .confirm-body'));`);
        const body = await admin.run(`return document.querySelector(
        'xxii-confirm .confirm-body').textContent;`);
        assert.match(body, /cannot be recalled/);
        await confirm(admin);
        await admin.wait(
          `return ${rowOf(second.deviceId)}.textContent.includes('Storage');`,
          60000,
        );
        await admin.wait(`return (await app.identity.membership())
        .devices.find((d) => d.deviceId === '${second.deviceId}')
        .preset === 'storage';`);
      },
    );

    await t.test('narrow screens do not overflow horizontally', async () => {
      await browser.request(
        'Emulation.setDeviceMetricsOverride',
        { width: 390, height: 844, deviceScaleFactor: 1, mobile: true },
        admin.tab,
      );
      await admin.wait(`return window.innerWidth <= 400;`);
      const over = await admin.run(`
        const root = document.documentElement;
        return { page: ${PAGE}.scrollWidth - ${PAGE}.clientWidth,
          root: root.scrollWidth - root.clientWidth };`);
      assert.ok(over.page <= 1, JSON.stringify(over));
      assert.ok(over.root <= 1, JSON.stringify(over));
      await browser.request(
        'Emulation.clearDeviceMetricsOverride',
        {},
        admin.tab,
      );
    });

    await t.test(
      'recovery warning stays until the package is confirmed',
      async () => {
        await admin.run(`${act('recovery-start')}.click();
        return true;`);
        await admin.wait(
          `return Boolean(${PAGE}.querySelector('[data-p="package"]'));`,
        );
        const text = await admin.run(
          `return ${PAGE}.querySelector('[data-p="package"]').textContent;`,
        );
        assert.match(text, /^XXII-RC1-/);
        const state = await admin.run(`return {
        disabled: ${act('recovery-register')}.disabled,
        warning: Boolean(${part('recovery-warning')}) };`);
        assert.deepEqual(state, { disabled: true, warning: true });
        await admin.run(
          `${PAGE}.querySelector('[data-p="saved"]').click(); return true;`,
        );
        await admin.wait(`return !${PAGE}.querySelector(
        '[data-act="recovery-register"]').disabled;`);
        await admin.run(`${act('recovery-register')}.click();
        return true;`);
        await admin.wait(
          `return !${part('recovery-warning')} &&
        (await app.identity.membership()).recovery.registered;`,
          60000,
        );
        await admin.wait(`
        return !${PAGE}.querySelector('[data-p="package"]') &&
          ${PAGE}.querySelector('.devices-notice')?.textContent
            .includes('Recovery package registered');`);
        await admin.run(`
        const input = ${PAGE}.querySelector('[data-p="verify"]');
        input.value = ${JSON.stringify(text)}; return true;`);
        await admin.run(`await app.devicesController.refresh(); return true;`);
        await admin.run(`
        ${PAGE}.querySelector('[data-act="recovery-verify"]').click();
        return true;`);
        await admin.wait(
          `return ${PAGE}.querySelector('.devices-notice')?.textContent
          .includes('matches this account');`,
          30000,
        );
      },
    );

    await t.test(
      'revoking needs confirmation and cuts the device off',
      async () => {
        await admin.run(
          `${actOf(second.deviceId, 'revoke')}.click(); return true;`,
        );
        await admin.wait(`return Boolean(document.querySelector(
        'xxii-confirm .confirm-body'));`);
        const body = await admin.run(`return document.querySelector(
        'xxii-confirm .confirm-body').textContent;`);
        assert.match(body, /nothing is wiped remotely/);
        assert.equal(
          await admin.run(
            `return (await app.identity.membership()).devices.length;`,
          ),
          2,
        );
        await confirm(admin);
        await admin.wait(devicesAre(1), 60000);
        await admin.wait(
          `return ${PAGE}.querySelectorAll('.row[data-device]').length === 1;`,
          30000,
        );
        await joiner.run(`app.openSettings('devices'); return true;`);
        await joiner.wait(
          `return Boolean(${PAGE}.querySelector('[data-part="revoked"]'));`,
          120000,
        );
      },
    );
  },
);
