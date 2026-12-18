'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');

const { ORIGIN, launch, startCallServer, READY_SW: READY } = harness;

const WORKER = `${ORIGIN}/worker.js`;

const REGISTER = `const options = { type: 'module', updateViaCache: 'none' };
  await navigator.serviceWorker.register('/worker.js', options);
  return (await navigator.serviceWorker.ready).active !== null;`;

const UNREGISTER = `const { serviceWorker } = navigator;
  const found = await serviceWorker.getRegistrations();
  await Promise.all(found.map((item) => item.unregister()));
  return found.length;`;

const delay = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const until = async (check, ms) => {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) return false;
    await delay(100);
  }
  return true;
};

const openIn = async (browser, browserContextId, url) => {
  const { sessionId } = await harness.openTab(browser, browserContextId);
  await browser.request('Page.navigate', { url }, sessionId);
  await harness.waitHref(browser, sessionId, ORIGIN);
  await harness.untilLoaded(browser, sessionId);
  return sessionId;
};

test('a worker kept after unregistration gives its storage back', async (t) => {
  await startCallServer(t);
  const browser = await launch(t);
  const versions = new Map();
  browser.on('ServiceWorker.workerVersionUpdated', ({ versions: list }) => {
    for (const item of list) versions.set(item.versionId, item);
  });
  const first = await harness.openAt(browser, `${ORIGIN}/`);
  const { browserContextId } = first;
  await harness.wait(browser, first.sessionId, READY, 60000);

  const { targetInfos } = await browser.request('Target.getTargets');
  const old = targetInfos.find((info) => info.url === WORKER);
  const attach = { targetId: old.targetId, flatten: true };
  await browser.request('Target.attachToTarget', attach);
  assert.equal(await harness.run(browser, first.sessionId, UNREGISTER), 1);
  await browser.request('Page.close', {}, first.sessionId);

  const icon = await openIn(browser, browserContextId, `${ORIGIN}/icon.svg`);
  await browser.request('ServiceWorker.enable', {}, icon);
  const kept = await until(
    () =>
      [...versions.values()].some(
        (item) =>
          item.status === 'redundant' && item.runningStatus === 'running',
      ),
    10000,
  );
  assert.ok(kept, 'the replaced worker keeps running while inspected');
  const active = await browser.evaluate(icon, `(async () => {${REGISTER}})()`);
  assert.equal(active, true);

  const back = await openIn(browser, browserContextId, `${ORIGIN}/`);
  await harness.wait(browser, back, READY, 20000);
});
