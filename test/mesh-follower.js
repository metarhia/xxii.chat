'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');
const { launch, startCallServer, untilLoaded, ORIGIN } = harness;
const { READY } = require('./fixtures/multi-device/pairing-kit.js');

const LABELS = [
  'Direct, end-to-end encrypted',
  'Through a relay that sees only encrypted data',
  'End-to-end encrypted, route unknown',
];

const tabOf = async (browser, browserContextId) => {
  const target = { url: `${ORIGIN}/`, browserContextId };
  const { targetId } = await browser.request('Target.createTarget', target);
  const attach = { targetId, flatten: true };
  const { sessionId } = await browser.request('Target.attachToTarget', attach);
  await browser.request('Runtime.enable', {}, sessionId);
  await browser.request('Page.enable', {}, sessionId);
  await untilLoaded(browser, sessionId);
  const run = (body) => harness.run(browser, sessionId, body);
  const wait = (body, ms = 30000) => harness.wait(browser, sessionId, body, ms);
  await wait(READY, 60000);
  return { run, wait, tab: sessionId };
};

const person = async (t, browser) => {
  const { browserContextId } = await browser.request(
    'Target.createBrowserContext',
  );
  t.after(() =>
    browser
      .request('Target.disposeBrowserContext', { browserContextId })
      .catch(() => undefined),
  );
  const first = await tabOf(browser, browserContextId);
  const identity = await first.run(`return await app.identity.identity();`);
  const open = () => tabOf(browser, browserContextId);
  return { ...first, peer: identity.deviceId, identity, open };
};

const authenticated = (other) => `const link = app.mesh.links.get(
  '${other.peer}');
  const found = link?.principal;
  return Boolean(link?.connected && found &&
    found.deviceId === '${other.identity.deviceId}');`;

const mountOf = (other) => `
  const { buildDevicesModel } = await import('/devices-view.js');
  const identity = await app.identity.identity();
  const membership = await app.identity.membership();
  const mine = (it) => it.deviceId === identity.deviceId;
  const own = membership.devices.find(mine);
  const second = { ...own, deviceId: '${other.peer}', admin: false };
  const devices = [...membership.devices, second];
  const overview = { reachable: ['${other.peer}'] };
  const input = { identity, overview, membership: { ...membership, devices } };
  const page = document.createElement('xxii-settings-devices');
  page.id = 'probe-devices';
  document.body.append(page);
  page.update(buildDevicesModel(input), [], [], null);
  return true;
`;

const rowOf = (other) => `
  const page = document.querySelector('#probe-devices');
  const row = page.querySelector('.row[data-device="${other.peer}"]');
  return {
    text: row?.textContent ?? '',
    retry: Boolean(row?.querySelector('[data-act="link-retry"]')),
  };
`;

const labelOf = (name) => `const state = app.protection.state('${name}');
  return state ? state.description.label : '';`;

const isLabelled = (name) => `const state = app.protection.state('${name}');
  return ${JSON.stringify(LABELS)}.includes(state?.description.label);`;

test(
  'a tab that does not run the mesh shows its links, failures and Retry',
  { timeout: 280000 },
  async (t) => {
    await startCallServer(t, { XXII_PERSIST_PRIVATE_CIPHERTEXT: '0' });
    const browser = await launch(t, []);
    const people = [await person(t, browser), await person(t, browser)];
    people.sort((left, right) => left.peer.localeCompare(right.peer));
    const [other, leader] = people;
    const follower = await leader.open();
    const named = `mesh:${other.peer}`;
    await leader.wait(authenticated(other), 60000);
    await other.wait(authenticated(leader), 60000);
    assert.equal(await leader.run(`return app.mesh.isLeader;`), true);
    assert.equal(await follower.run(`return app.mesh.isLeader;`), false);
    assert.equal(await follower.run(`return app.mesh.links.size;`), 0);

    await t.test('the follower says how the link is protected', async () => {
      await follower.wait(isLabelled(named), 60000);
      const label = await follower.run(labelOf(named));
      assert.ok(LABELS.includes(label), label);
      assert.equal(label, await leader.run(labelOf(named)));
      assert.equal(await follower.run(mountOf(other)), true);
      const row = await follower.run(rowOf(other));
      assert.ok(row.text.includes(label), row.text);
      assert.equal(row.retry, false);
    });

    await t.test('a failed link shows its code and Retry there', async () => {
      await leader.run(`
        globalThis.failedLink = app.mesh.links.get('${other.peer}');
        globalThis.failedLink.emit('failed', 'EUNTRUSTED');
        return true;`);
      await follower.wait(
        `return document.querySelector('#probe-devices')
          .textContent.includes('Connection blocked (EUNTRUSTED)');`,
      );
      const row = await follower.run(rowOf(other));
      assert.match(row.text, /Automatic retry at /);
      assert.equal(row.retry, true);
      const notice = await follower.run(
        `return app.protection.summary.notice;`,
      );
      assert.doesNotMatch(notice, /blocked|EUNTRUSTED/);
    });

    await t.test('Retry in the follower re-links in the leader', async () => {
      await follower.run(`document.querySelector(
        '#probe-devices [data-act="link-retry"]').click(); return true;`);
      await leader.wait(authenticated(other), 60000);
      await other.wait(authenticated(leader), 60000);
      assert.equal(
        await leader.run(`return app.mesh.links.get('${other.peer}')
          !== globalThis.failedLink;`),
        true,
      );
      await follower.wait(
        `return !document.querySelector('#probe-devices')
          .textContent.includes('Connection blocked') &&
          Boolean(app.protection.state('${named}'));`,
        60000,
      );
      const row = await follower.run(rowOf(other));
      assert.ok(
        LABELS.some((label) => row.text.includes(label)),
        row.text,
      );
      assert.equal(row.retry, false);
    });

    await t.test('the label goes when the link ends', async () => {
      await leader.run(`app.mesh.dropDevice('${other.peer}'); return true;`);
      await follower.wait(`return app.protection.state('${named}') === null;`);
      const row = await follower.run(rowOf(other));
      assert.equal(
        LABELS.some((label) => row.text.includes(label)),
        false,
      );
    });
  },
);
