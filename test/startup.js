'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const harness = require('./harness.js');

const { ORIGIN, launch, startServer, stopServer, untilLoaded } = harness;

const NAMES = [
  'xxii-app',
  'xxii-chat-sidebar',
  'xxii-chat-header',
  'xxii-chat-scroll',
  'xxii-chat-timeline',
  'xxii-chat-composer',
  'xxii-settings',
  'xxii-recordings-screen',
  'xxii-chat-panel',
  'xxii-menu',
  'xxii-lightbox',
  'xxii-toast',
];

const openPage = async (browser) => {
  const url = `${ORIGIN}/`;
  const created = await browser.request('Target.createTarget', { url });
  const targetId = created.targetId;
  const attach = { targetId, flatten: true };
  const target = await browser.request('Target.attachToTarget', attach);
  const sessionId = target.sessionId;
  await browser.request('Runtime.enable', {}, sessionId);
  await browser.request('Page.enable', {}, sessionId);
  await untilLoaded(browser, sessionId);
  return sessionId;
};

test('application starts and joins the mesh', { timeout: 60000 }, async (t) => {
  const dataPath = await fs.mkdtemp(path.join(os.tmpdir(), 'xxii-startup-'));
  t.after(() => fs.rm(dataPath, { recursive: true, force: true }));
  const server = await startServer(dataPath);
  t.after(() => stopServer(server));
  const browser = await launch(t);
  const session = await openPage(browser);
  await harness.wait(browser, session, harness.READY);
  const names = JSON.stringify(NAMES);
  const state = await harness.run(
    browser,
    session,
    `const names = ${names};
    return {
      defined: names.every((name) => customElements.get(name)),
      messages: Boolean(document.querySelector('#chat-messages')),
      api: Boolean(app.api),
      connected: app.connected === true,
      peer: app.mesh.peers.has(app.peerId),
      controller: Boolean(navigator.serviceWorker.controller),
      source: app.uplink.link.source !== '',
    };`,
  );
  assert.equal(state.defined, true);
  assert.equal(state.messages, true);
  assert.equal(state.api, true);
  assert.equal(state.connected, true);
  assert.equal(state.peer, true);
  assert.equal(state.controller, true);
  assert.equal(state.source, true);
  assert.equal(
    browser.errors.some((line) => /SyntaxError/.test(line)),
    false,
  );
});
