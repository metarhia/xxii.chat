'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');

const { ORIGIN, launch, startCallServer, READY_SW: READY } = harness;

const PASSWORD = 'correct horse battery';
const LOCKED = `return document.querySelector('.lock-screen') !== null;`;

const openTab = async (browser, browserContextId) => {
  const blank = { url: 'about:blank', browserContextId };
  const { targetId } = await browser.request('Target.createTarget', blank);
  const attach = { targetId, flatten: true };
  const { sessionId } = await browser.request('Target.attachToTarget', attach);
  await browser.request('Runtime.enable', {}, sessionId);
  await browser.request('Page.enable', {}, sessionId);
  await browser.request('Page.navigate', { url: `${ORIGIN}/` }, sessionId);
  await harness.waitHref(browser, sessionId, ORIGIN);
  await harness.untilLoaded(browser, sessionId);
  return { targetId, sessionId };
};

const covered = (browser, session, body) =>
  browser.evaluate(
    session,
    `(async () => {
      const { app } = await import('/domain.js');
      ${body}
    })()`,
  );

const unlockWith = (password) => `
  const screen = document.querySelector('.lock-screen');
  screen.querySelector('.lock-password').value = ${JSON.stringify(password)};
  screen.querySelector('.lock-unlock').click();
  return true;
`;

test('password protection locks, resumes and shares a session', async (t) => {
  await startCallServer(t);
  const browser = await launch(t);
  const first = await harness.openAt(browser, `${ORIGIN}/`);
  const { browserContextId } = first;
  const run = (session, body) => harness.run(browser, session, body);
  const wait = (session, body) => harness.wait(browser, session, body, 60000);
  await wait(first.sessionId, READY);
  const device = await run(first.sessionId, 'return app.deviceId;');
  const enabled = await run(
    first.sessionId,
    `await app.session.enable(${JSON.stringify(PASSWORD)});
    return app.session.state;`,
  );
  assert.equal(enabled, 'unlocked');

  const second = await openTab(browser, browserContextId);
  await wait(second.sessionId, READY);
  assert.equal(await run(second.sessionId, LOCKED), false);
  assert.equal(
    await run(second.sessionId, 'return app.session.state;'),
    'unlocked',
  );

  await browser.request('Target.closeTarget', { targetId: first.targetId });
  await run(second.sessionId, 'globalThis.kept = true; return true;');
  await new Promise((resolve) => {
    setTimeout(resolve, 6000);
  });
  const status = await run(
    second.sessionId,
    'return (await app.session.status()).state;',
  );
  assert.equal(status, 'unlocked');

  await browser.request('ServiceWorker.enable', {}, second.sessionId);
  await browser.request('ServiceWorker.stopAllWorkers', {}, second.sessionId);
  await wait(
    second.sessionId,
    `const { state } = await app.session.status();
    return state === 'unlocked' && globalThis.kept === true;`,
  );
  assert.equal(await run(second.sessionId, LOCKED), false);
  await wait(second.sessionId, READY);

  await run(second.sessionId, `app.session.lock(); return true;`);
  await harness.untilLoaded(browser, second.sessionId);
  await wait(second.sessionId, LOCKED);
  const screenText = await run(
    second.sessionId,
    `return document.querySelector('.lock-screen').textContent;`,
  );
  assert.match(screenText, /Locked/);
  const hint = await run(
    second.sessionId,
    `return document.querySelector('.lock-password').autocomplete;`,
  );
  assert.equal(hint, 'off');
  assert.doesNotMatch(screenText, new RegExp(device.slice(0, 12)));
  await run(second.sessionId, unlockWith('a wrong password'));
  await wait(
    second.sessionId,
    `return document.querySelector('.lock-error').textContent ===
      'Wrong password';`,
  );
  await run(second.sessionId, unlockWith(PASSWORD));
  await wait(second.sessionId, READY);
  assert.equal(await run(second.sessionId, 'return app.deviceId;'), device);

  await browser.request('Target.closeTarget', { targetId: second.targetId });
  const reopened = await openTab(browser, browserContextId);
  await wait(reopened.sessionId, LOCKED);
  await run(reopened.sessionId, unlockWith(PASSWORD));
  await wait(reopened.sessionId, READY);
  const disabled = await run(
    reopened.sessionId,
    `await app.session.disable(${JSON.stringify(PASSWORD)});
    return [app.session.state, app.deviceId];`,
  );
  assert.deepEqual(disabled, ['unprotected', device]);
});

const SECURITY = `
  const page = document.querySelector('[data-page="security"]');
  const shown = (id) => !page.querySelector(id).hidden;
  return {
    visible: !page.hidden,
    state: page.querySelector('#security-state').textContent,
    lock: shown('#security-lock'),
    enable: shown('#security-enable'),
    change: shown('#security-change'),
    statements: page.querySelectorAll('.security-statements li').length,
    idle: page.querySelector('#security-idle').value,
  };
`;

const submit = (form, fields) => `
  const form = document.querySelector('#${form}');
  const values = ${JSON.stringify(fields)};
  for (const [name, value] of Object.entries(values)) {
    form.elements[name].value = value;
  }
  form.requestSubmit();
  return true;
`;

test('security settings turn protection on and off', async (t) => {
  await startCallServer(t);
  const browser = await launch(t);
  const { sessionId } = await harness.openAt(browser, `${ORIGIN}/`);
  const run = (body) => harness.run(browser, sessionId, body);
  const wait = (body) => harness.wait(browser, sessionId, body, 60000);
  await wait(READY);
  await run(`app.openSettings('security'); return true;`);
  const off = await run(SECURITY);
  assert.equal(off.visible, true);
  assert.equal(off.lock, false);
  assert.equal(off.enable, true);
  assert.equal(off.statements, 4);
  assert.equal(off.idle, '900000');
  await run(
    submit('security-enable', { password: PASSWORD, repeat: 'different' }),
  );
  await wait(`return document.querySelector('#security-error').textContent
    === 'The passwords do not match';`);
  await run(
    submit('security-enable', { password: PASSWORD, repeat: PASSWORD }),
  );
  await wait(`return app.session.state === 'unlocked' &&
    !document.querySelector('#security-lock').hidden;`);
  const on = await run(SECURITY);
  assert.equal(on.change, true);
  assert.equal(on.enable, false);
  await run(`const select = document.querySelector('#security-idle');
    select.value = '300000';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;`);
  await wait(`return app.session.policy.idle === 300000 &&
    (await app.session.status()).policy.idle === 300000;`);
  await run(submit('security-disable', { current: 'a wrong password' }));
  await wait(`return document.querySelector('#security-error').textContent
    === 'Wrong password. Password protection is on';`);
  await run(submit('security-disable', { current: PASSWORD }));
  await wait(`return app.session.state === 'unprotected' &&
    document.querySelector('#security-lock').hidden;`);
});

test('a lock hides the app even when unload is cancelled', async (t) => {
  await startCallServer(t);
  const browser = await launch(t);
  const { sessionId } = await harness.openAt(browser, `${ORIGIN}/`);
  const run = (body) => harness.run(browser, sessionId, body);
  const wait = (body) => harness.wait(browser, sessionId, body, 60000);
  await wait(READY);
  await run(`await app.session.enable(${JSON.stringify(PASSWORD)});
    window.addEventListener('beforeunload', (event) => {
      event.preventDefault();
      event.returnValue = true;
    });
    return true;`);
  const click = { x: 5, y: 5, button: 'left', clickCount: 1 };
  for (const type of ['mousePressed', 'mouseReleased']) {
    await browser.request(
      'Input.dispatchMouseEvent',
      { type, ...click },
      sessionId,
    );
  }
  const dialogs = [];
  browser.on('Page.javascriptDialogOpening', (params, target) => {
    dialogs.push(params.type);
    browser
      .request('Page.handleJavaScriptDialog', { accept: false }, target)
      .catch(() => {});
  });
  await run('globalThis.stayed = true; app.session.lock(); return true;');
  await new Promise((resolve) => {
    setTimeout(resolve, 1000);
  });
  assert.deepEqual(dialogs, ['beforeunload']);
  const shown = await covered(
    browser,
    sessionId,
    `const shell = document.querySelector('xxii-app');
    return {
      stayed: globalThis.stayed === true,
      state: app.session.state,
      appShown: shell !== null && getComputedStyle(shell).display !== 'none',
      cover: document.querySelector('.lock-screen') !== null,
    };`,
  );
  assert.deepEqual(shown, {
    stayed: true,
    state: 'locked',
    appShown: false,
    cover: true,
  });
});

const LOSE_PROTECT_REPLY = `
  const send = ServiceWorker.prototype.postMessage;
  ServiceWorker.prototype.postMessage = function (data, transfer) {
    if (data?.op !== 'protect') return send.call(this, data, transfer);
    const [port] = transfer;
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ({ data: reply }) => {
      if (Object.hasOwn(reply, 'contract')) return void port.postMessage(reply);
      const error = { code: 'session/error', message: 'Reply lost' };
      port.postMessage({ error });
    };
    return send.call(this, data, [port2]);
  };
  return true;
`;

test('a failed enable shows whether protection is on', async (t) => {
  await startCallServer(t);
  const browser = await launch(t);
  const { sessionId } = await harness.openAt(browser, `${ORIGIN}/`);
  const run = (body) => harness.run(browser, sessionId, body);
  const wait = (body) => harness.wait(browser, sessionId, body, 60000);
  await wait(READY);
  await run(`app.openSettings('security'); return true;`);
  await run(LOSE_PROTECT_REPLY);
  await run(
    submit('security-enable', { password: PASSWORD, repeat: PASSWORD }),
  );
  await wait(`return document.querySelector('#security-error').textContent
    !== '';`);
  const shown = await run(`return {
    error: document.querySelector('#security-error').textContent,
    state: app.session.state,
    stored: (await app.session.status()).state,
    lock: !document.querySelector('#security-lock').hidden,
  };`);
  assert.deepEqual(shown, {
    error: 'Reply lost. Password protection is on',
    state: 'unlocked',
    stored: 'unlocked',
    lock: true,
  });
});

test('a page that cancelled its lock reload never rejoins', async (t) => {
  await startCallServer(t);
  const browser = await launch(t);
  const first = await harness.openAt(browser, `${ORIGIN}/`);
  const { sessionId, browserContextId } = first;
  const run = (session, body) => harness.run(browser, session, body);
  const wait = (session, body) => harness.wait(browser, session, body, 60000);
  const pause = (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  await wait(sessionId, READY);
  await run(
    sessionId,
    `await app.session.enable(${JSON.stringify(PASSWORD)});
    window.addEventListener('beforeunload', (event) => {
      event.preventDefault();
      event.returnValue = true;
    });
    globalThis.sent = [];
    const send = ServiceWorker.prototype.postMessage;
    ServiceWorker.prototype.postMessage = function (data, transfer) {
      globalThis.sent.push(data?.op);
      return send.call(this, data, transfer);
    };
    return true;`,
  );
  const click = { x: 5, y: 5, button: 'left', clickCount: 1 };
  for (const type of ['mousePressed', 'mouseReleased']) {
    await browser.request(
      'Input.dispatchMouseEvent',
      { type, ...click },
      sessionId,
    );
  }
  browser.on('Page.javascriptDialogOpening', (params, target) => {
    browser
      .request('Page.handleJavaScriptDialog', { accept: false }, target)
      .catch(() => {});
  });
  await run(sessionId, 'app.session.lock(); globalThis.sent = []; return 1;');
  await pause(1000);

  const second = await openTab(browser, browserContextId);
  await wait(second.sessionId, LOCKED);
  await run(second.sessionId, unlockWith(PASSWORD));
  await wait(second.sessionId, READY);
  await pause(1000);
  const joined = await covered(browser, sessionId, 'return app.session.state;');
  await run(second.sessionId, 'app.session.lock(); return true;');
  await pause(1000);
  await covered(
    browser,
    sessionId,
    `const event = new MessageEvent('message', {
      data: { type: 'xxii:session', op: 'need-resume' },
    });
    navigator.serviceWorker.dispatchEvent(event);
    return true;`,
  );
  await pause(1000);
  const after = await covered(
    browser,
    sessionId,
    `return {
      state: app.session.state,
      sent: globalThis.sent.filter((op) => op === 'join' || op === 'resume'),
      body: [...document.body.children].map((node) => node.className),
    };`,
  );
  assert.deepEqual(
    { joined, ...after },
    { joined: 'locked', state: 'locked', sent: [], body: ['lock-screen'] },
  );
});
