'use strict';

const harness = require('../harness.js');

const JOIN = `const button = document.querySelector(
    '#prejoin [data-action=join]');
  if (!button || button.disabled) return false;
  button.click();
  return true;`;

const joinCall = async (page, token = '') => {
  await page.front();
  const joined = await page.run(`
    await app.startCall(app.chat, { token: ${JSON.stringify(token)} });
    return { token: app.callToken, endpoint: app.callSession.endpoint };`);
  await page.wait(JOIN);
  await page.wait(`return app.callStage?.mode === 'call';`);
  return joined;
};

const waitFor = (browser, session, body, timeoutMs = 20000) =>
  harness.waitUntil(browser, session, body, { timeoutMs, front: true });

const startCall = async (t, browser) => {
  const first = await harness.openAs(t, browser, 'alex');
  const second = await harness.openAs(t, browser, 'bob');
  const left = first.sessionId;
  const right = second.sessionId;
  const token = await harness.run(
    browser,
    left,
    'await app.startCall(app.chat); return app.callToken;',
  );
  await harness.run(
    browser,
    right,
    `await app.startCall(app.chat, { token: ${JSON.stringify(token)} });`,
  );
  await waitFor(browser, left, JOIN);
  await waitFor(browser, right, JOIN);
  const linked = 'return app.callSession?.linkCount === 1;';
  await waitFor(browser, left, linked);
  await waitFor(browser, right, linked);
  return { left, right, first, second };
};

module.exports = { JOIN, joinCall, startCall, waitFor };
