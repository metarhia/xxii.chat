'use strict';

const assert = require('node:assert/strict');

const harness = require('../../harness.js');

const { ORIGIN, untilLoaded, waitHref } = harness;

const PEERS = [
  '00000000-0000-4000-8000-0000000000a1',
  '00000000-0000-4000-8000-0000000000b2',
  '00000000-0000-4000-8000-0000000000c3',
];
const REGISTER = `(async () => {
  const options = { type: 'module', updateViaCache: 'none' };
  await navigator.serviceWorker.register('/worker.js', options);
  const registration = await navigator.serviceWorker.ready;
  return registration.active.scriptURL;
})()`;
const READY = `return app.connected && navigator.serviceWorker.controller &&
  Boolean(app.identity) && (await app.identity.ready()).state === 'ready' &&
  Boolean(app.api.link) &&
  (await app.api.identity.upstream()).state === 'authenticated';`;

const installation = async (t, browser, peer) => {
  const created = await browser.request('Target.createBrowserContext');
  const { browserContextId } = created;
  t.after(() =>
    browser
      .request('Target.disposeBrowserContext', { browserContextId })
      .catch(() => undefined),
  );
  const open = async (url, source = '') => {
    const blank = { url: 'about:blank', browserContextId };
    const { targetId } = await browser.request('Target.createTarget', blank);
    const attach = { targetId, flatten: true };
    const found = await browser.request('Target.attachToTarget', attach);
    const { sessionId } = found;
    await browser.request('Runtime.enable', {}, sessionId);
    await browser.request('Page.enable', {}, sessionId);
    const seed = `localStorage.setItem('xxii:peer', '${peer}');`;
    const script = { source: seed + '\n' + source };
    const add = 'Page.addScriptToEvaluateOnNewDocument';
    await browser.request(add, script, sessionId);
    await browser.request('Page.navigate', { url }, sessionId);
    await waitHref(browser, sessionId, ORIGIN);
    await untilLoaded(browser, sessionId);
    return sessionId;
  };
  const probe = await open(`${ORIGIN}/icon.svg`);
  await browser.evaluate(probe, REGISTER);
  const make = (tab) => ({
    tab,
    run: (body) => harness.run(browser, tab, body),
    wait: (body, ms = 30000) => harness.wait(browser, tab, body, ms),
  });
  return { open: async (url, source) => make(await open(url, source)), make };
};

const DIALOG = `document.querySelector('xxii-pairing')`;

const click = (part) =>
  `const node = ${DIALOG}.querySelector('${part}');
   if (!node) throw new Error('missing ${part}');
   node.click(); return true;`;

const typeInto = (part, value) =>
  `const node = ${DIALOG}.querySelector('${part}');
   node.value = ${JSON.stringify(value)};
   node.dispatchEvent(new Event('input', { bubbles: true }));
   return true;`;

const codeOf = (side) =>
  side.run(`const node = ${DIALOG}.querySelector('.pairing-code');
    return node ? node.textContent.replace(/\\D/g, '') : '';`);

const approve = async (side, other) => {
  await side.wait(
    `return Boolean(${DIALOG}?.querySelector('[data-p="sas"]')) &&
    Boolean(${DIALOG}.querySelector('.pairing-code'));`,
    60000,
  );
  await other.wait(
    `return Boolean(${DIALOG}?.querySelector('.pairing-code'));`,
    60000,
  );
  const theirs = await codeOf(other);
  assert.match(theirs, /^\d{8}$/);
  await side.run(typeInto('[data-p="sas"]', theirs));
  await side.run(click('[data-act="approve"]'));
};

const isUser = (userId) =>
  `return (await app.identity.identity()).userId === '${userId}';`;

const isUpstream = (userId) => `const up = await app.api.identity.upstream();
  return up.state === 'authenticated' && up.userId === '${userId}';`;

const userOf = (side) =>
  side.run(`const found = await app.identity.identity();
    return { userId: found.userId, deviceId: found.deviceId,
      enrolled: found.enrolled };`);

module.exports = {
  PEERS,
  READY,
  DIALOG,
  installation,
  click,
  typeInto,
  codeOf,
  approve,
  isUser,
  isUpstream,
  userOf,
};
