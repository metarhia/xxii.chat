'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');

const { ORIGIN, launch, untilLoaded } = harness;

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

const buttonText = `const button = document.querySelector(
  '.topbar [data-action="call"]');
  const text = button?.getAttribute('aria-label') ?? '';
  return { action: button ? button.dataset.action : '', text };`;

const esc = `const event = new KeyboardEvent('keydown', {
  key: 'Escape',
  bubbles: true,
  cancelable: true,
});
document.dispatchEvent(event);
return true;`;

const settled = `const button = document.querySelector(
  '.topbar [data-action="call"]');
  const text = button?.getAttribute('aria-label') ?? '';
  const open = document.getElementById('prejoin') !== null;
  const leaving = app.callLeaving !== null;
  const live = app.messageList.textContent.includes('in call');
  return !open && !leaving && text === 'Call' && !live;`;

test('call button and timeline cards', { timeout: 120000 }, async (t) => {
  await harness.startCallServer(t);
  const browser = await launch(t);
  const run = (session, body) => harness.run(browser, session, body);
  const wait = (session, body, timeoutMs = 15000) =>
    harness.wait(browser, session, body, timeoutMs);
  const ready = `return app.connected && app.mesh.peers.has(app.deviceId) &&
    Boolean(globalThis.__xxiiHostedSetup && app.replica.get('general'));`;

  const session = await openPage(browser);
  await wait(session, ready);
  await run(session, `app.selectChat('general'); return true;`);
  const button = await run(session, buttonText);
  assert.equal(button.action, 'call');
  assert.equal(button.text, 'Call');

  await run(
    session,
    `document.querySelector('.topbar [data-action="call"]').click();
    return true;`,
  );
  await wait(session, 'return document.getElementById("prejoin") !== null;');
  await run(session, esc);
  await wait(session, settled);

  const nick = 'Ada';
  const nickJson = JSON.stringify(nick);
  const saved = await run(
    session,
    `const { startCall } = await import('/chat.js');
    const id = crypto.randomUUID();
    const { userId: principal } = await app.api.identity.identity();
    await startCall(app.replica, {
      id,
      chat: app.chat,
      host: principal,
      nick: ${nickJson},
      timestamp: Date.now(),
    });
    return { id, principal, host: app.replica.get(id)?.host };`,
  );
  assert.match(saved.principal, /^[0-9a-f]{64}$/);
  assert.equal(saved.host, saved.principal);
  const label = `const card = app.messageList.querySelector(
    'xxii-call-card[data-id="${saved.id}"]');
    const text = card?.textContent ?? '';`;
  await wait(
    session,
    `${label} return text.includes(${nickJson}) && text.includes('started');`,
  );
  await run(
    session,
    `const { endCall } = await import('/chat.js');
    await endCall(app.replica, ${JSON.stringify(saved.id)}, {
      ended: Date.now(),
      peak: 2,
      names: ${nickJson},
    });
    return true;`,
  );
  await wait(
    session,
    `${label} return text.includes(${nickJson}) && text.includes(' min · ');`,
  );
});
