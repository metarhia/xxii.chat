'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');
const { launch, startCallServer, openPerson, establishDirect } = harness;
const { READY } = require('./fixtures/multi-device/pairing-kit.js');

const LABELS = [
  'Direct, end-to-end encrypted',
  'Through a relay that sees only encrypted data',
  'End-to-end encrypted, route unknown',
];

const person = async (t, browser) => {
  const tab = await openPerson(t, browser);
  const run = (body) => harness.run(browser, tab, body);
  const wait = (body, timeoutMs = 30000) =>
    harness.wait(browser, tab, body, timeoutMs);
  await wait(READY, 60000);
  const identity = await run(`return await app.identity.identity();`);
  return { peer: identity.deviceId, tab, run, wait, identity };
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
  globalThis.mounted = { buildDevicesModel, identity, overview,
    membership: { ...membership, devices } };
  const page = document.createElement('xxii-settings-devices');
  page.id = 'probe-devices';
  document.body.append(page);
  const model = buildDevicesModel(globalThis.mounted);
  page.update(model, [], null);
  return model.devices.length;
`;

const rowOf = (other) => `
  const page = document.querySelector('#probe-devices');
  const row = page.querySelector('.row[data-device="${other.peer}"]');
  return {
    text: row?.textContent ?? '',
    retry: Boolean(row?.querySelector('[data-act="link-retry"]')),
  };
`;

test(
  'mesh links are labelled, and a failed one shows its code and Retry',
  { timeout: 240000 },
  async (t) => {
    await startCallServer(t, { XXII_PERSIST_PRIVATE_CIPHERTEXT: '0' });
    const browser = await launch(t, []);
    const people = [await person(t, browser), await person(t, browser)];
    people.sort((left, right) => left.peer.localeCompare(right.peer));
    const [first, second] = people;
    await establishDirect(browser, first.tab, second.tab);
    await first.wait(authenticated(second), 60000);
    await second.wait(authenticated(first), 60000);
    const watching = `return app.protection.state('mesh:${first.peer}')
      ?.description.label ?? '';`;

    await t.test('the link says how it is protected', async () => {
      const label = await second.run(watching);
      assert.ok(LABELS.includes(label), label);
      assert.doesNotMatch(label, /not verified/);
      const summary = await second.run(`return app.protection.summary.notice`);
      assert.doesNotMatch(summary, /blocked/);
    });

    await t.test('the contact and the devices page show it', async () => {
      const label = await second.run(watching);
      const user = first.identity.userId;
      const title = await second.run(`
        const dot = document.querySelector(
          '.nav-item[data-peer="${user}"] .dot');
        return dot?.title ?? '';`);
      assert.ok(title.endsWith(` · ${label}`), title);
      assert.equal(await second.run(mountOf(first)), 2);
      const row = await second.run(rowOf(first));
      assert.ok(row.text.includes(label), row.text);
      assert.equal(row.retry, false);
    });

    await t.test(
      'a failed link cancels a call and shows its code and Retry',
      async () => {
        await second.run(`
        const worker = app.metacom;
        const call = worker.call;
        worker.call = function(unit, method, args, options) {
          if (unit !== 'peerfiles' || method !== 'serveHave') {
            return call.apply(this, arguments);
          }
          delete worker.call;
          globalThis.checking = args.device;
          return new Promise((resolve) => {
            options.signal.addEventListener('abort', () => {
              globalThis.cancelled = true;
              resolve({ ids: [] });
            });
          });
        };`);
        await first.run(`
          const device = '${second.peer}';
          const link = app.mesh.links.get(device);
          const frame = { device, scope: link.scope, ids: [] };
          window.inventory = link.protectedFile(frame).catch(e => e.code);`);
        await second.wait(`return globalThis.checking === '${first.peer}';`);
        await second.run(`
        globalThis.failedLink = app.mesh.links.get('${first.peer}');
        globalThis.failedLink.emit('failed', 'EUNTRUSTED');
        return true;`);
        await second.wait(`return !app.mesh.links.has('${first.peer}');`);
        await second.wait('return globalThis.cancelled;');
        assert.equal(await first.run('return window.inventory;'), 'ECONNRESET');
        await second.wait(
          `return document.querySelector('#probe-devices')
          .textContent.replace(/[\\u2068\\u2069]/g, '')
          .includes('Connection blocked (EUNTRUSTED)');`,
        );
        const row = await second.run(rowOf(first));
        assert.match(row.text, /The peer key was not accepted\./);
        assert.match(row.text, /Automatic retry at /);
        assert.equal(row.retry, true);
        assert.equal(
          await second.run(`return app.mesh.cooldowns.has(
        '${first.peer}');`),
          true,
        );
        const noticed = await second.run(
          `return app.protection.summary.notice;`,
        );
        assert.equal(noticed.includes('EUNTRUSTED'), false);
      },
    );

    await t.test(
      'Retry builds a fresh link under the same policy',
      async () => {
        await second.run(`document.querySelector(
        '#probe-devices [data-act="link-retry"]').click(); return true;`);
        await second.wait(authenticated(first), 60000);
        await first.wait(authenticated(second), 60000);
        const fresh = await second.run(`return app.mesh.links.get(
        '${first.peer}') !== globalThis.failedLink;`);
        assert.equal(fresh, true);
        assert.equal(await second.run(`return app.mesh.cooldowns.size;`), 0);
        await second.wait(
          `return !document.querySelector('#probe-devices')
          .textContent.includes('Connection blocked');`,
        );
        const row = await second.run(rowOf(first));
        assert.ok(
          LABELS.some((label) => row.text.includes(label)),
          row.text,
        );
        assert.equal(row.retry, false);
      },
    );
  },
);

const FACTS = `
  const hop = { link: 'webrtc', network: true, encryption: 'dtls',
    authenticated: 'verified', name: 'peer', loopback: false,
    fingerprints: null, remote: null };
  const facts = (route) => ({
    version: 1,
    hops: [{ ...hop, route }],
    endpoint: { state: 'established', code: '', role: 'initiator',
      sealing: 'selected', peer: { verified: true }, audience: '',
      binding: 'dtls', id: 'x' },
    ordinary: 'endpoint', selected: 'endpoint', intermediaries: 'none',
  });
`;

const SIDEBAR = `document.querySelector('#probe-sidebar [data-peer="u1"]')`;
const MEMBER = `document.querySelector('#probe-panel [data-peer="u1"]')`;

test('contact and member notes follow a link that changes', async (t) => {
  await startCallServer(t);
  const browser = await launch(t);
  const { sessionId } = await harness.openAt(browser, `${harness.ORIGIN}/`);
  const run = (body) => harness.run(browser, sessionId, body);
  const wait = (body) => harness.wait(browser, sessionId, body, 60000);
  await wait(harness.READY_SW);
  await run(`
    ${FACTS}
    const { protectionBoard } = await import('/protection-board.js');
    globalThis.entry = protectionBoard.track('mesh:probe', {
      protection: facts('direct'), kind: 'mesh', owner: 'u1' });
    globalThis.facts = facts;
    const sidebar = document.createElement('xxii-chat-sidebar');
    sidebar.id = 'probe-sidebar';
    const panel = document.createElement('xxii-chat-panel');
    panel.id = 'probe-panel';
    document.body.append(sidebar, panel);
    sidebar.paintContacts([{ kind: 'contact', id: 'u1', name: 'ann',
      status: 'linked', statusLabel: 'webrtc', avatar: '', unread: 0,
      replies: 0, time: '', active: false, pinned: false, call: null }]);
    panel.paintMembers([{ avatar: '', peer: 'u1', status: 'linked',
      nick: 'ann', state: 'webrtc, today' }]);
    return true;
  `);
  const notes = `return {
    title: ${SIDEBAR}.querySelector('.dot').title,
    aria: ${SIDEBAR}.querySelector('.name').getAttribute('aria-description'),
    member: ${MEMBER}.querySelector('.state').textContent,
  };`;
  const direct = await run(notes);
  assert.equal(direct.title, 'webrtc · Direct, end-to-end encrypted');
  assert.equal(direct.aria, direct.title);
  assert.equal(direct.member, 'webrtc, today · Direct, end-to-end encrypted');
  await run(`globalThis.entry.update({ protection: globalThis.facts('relay'),
    kind: 'mesh', owner: 'u1' }); return true;`);
  const relay = await run(notes);
  const text = 'Through a relay that sees only encrypted data';
  assert.equal(relay.title, `webrtc · ${text}`);
  assert.equal(relay.aria, relay.title);
  assert.equal(relay.member, `webrtc, today · ${text}`);
  await run(`globalThis.entry.release(); return true;`);
  const gone = await run(notes);
  assert.equal(gone.title, 'webrtc');
  assert.equal(gone.member, 'webrtc, today');
});

test('a device that is connecting says so, without Retry', async (t) => {
  await startCallServer(t);
  const browser = await launch(t);
  const { sessionId } = await harness.openAt(browser, `${harness.ORIGIN}/`);
  const run = (body) => harness.run(browser, sessionId, body);
  const wait = (body) => harness.wait(browser, sessionId, body, 60000);
  await wait(harness.READY_SW);
  await wait(`return Boolean(await app.identity.membership());`);
  const peer = 'f'.repeat(64);
  await run(mountOf({ peer }));
  await run(`
    const { protectionBoard } = await import('/protection-board.js');
    globalThis.entry = protectionBoard.track('connecting:${peer}', {
      protection: null, kind: 'mesh', connecting: true });
    return true;`);
  const row = await run(rowOf({ peer }));
  assert.ok(row.text.includes('Connecting…'), row.text);
  assert.equal(row.retry, false);
  await run(`globalThis.entry.release(); return true;`);
  const gone = await run(rowOf({ peer }));
  assert.equal(gone.text.includes('Connecting…'), false);
});

test('a contact that this tab is not linked to has the note', async (t) => {
  await startCallServer(t);
  const browser = await launch(t);
  const { sessionId } = await harness.openAt(browser, `${harness.ORIGIN}/`);
  const run = (body) => harness.run(browser, sessionId, body);
  const wait = (body) => harness.wait(browser, sessionId, body, 60000);
  await wait(harness.READY_SW);
  await run(`
    ${FACTS}
    const { protectionBoard } = await import('/protection-board.js');
    globalThis.entry = protectionBoard.track('mesh:probe', {
      protection: facts('direct'), kind: 'mesh', owner: 'u1' });
    const sidebar = document.createElement('xxii-chat-sidebar');
    sidebar.id = 'probe-sidebar';
    const panel = document.createElement('xxii-chat-panel');
    panel.id = 'probe-panel';
    document.body.append(sidebar, panel);
    sidebar.paintContacts([{ kind: 'contact', id: 'u1', name: 'ann',
      status: 'online', statusLabel: 'online', avatar: '', unread: 0,
      replies: 0, time: '', active: false, pinned: false, call: null }]);
    panel.paintMembers([{ avatar: '', peer: 'u1', status: 'online',
      nick: 'ann', state: 'online, today' }]);
    return true;
  `);
  const found = await run(`return {
    title: ${SIDEBAR}.querySelector('.dot').title,
    member: ${MEMBER}.querySelector('.state').textContent,
  };`);
  const label = 'Direct, end-to-end encrypted';
  assert.equal(found.title, `online · ${label}`);
  assert.equal(found.member, `online, today · ${label}`);
  await run(`globalThis.entry.release(); return true;`);
  const gone = await run(`return ${SIDEBAR}.querySelector('.dot').title;`);
  assert.equal(gone, 'online');
});
