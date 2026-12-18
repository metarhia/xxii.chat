'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

const harness = require('./harness.js');

const { ORIGIN, launch, openAt, keep, startCallServer, closeDesk } = harness;

const inPage = (body) => `(async () => {
  if (!document.querySelector('xxii-app')) return null;
  const { app } = await import('/domain.js');
  ${body}
})()`;

const NOTICE = `const notice = document.querySelector('#access-notice');
  const isShown = app.connected && !notice.classList.contains('hidden');
  return isShown ? notice.textContent : null;`;

test('an account the node has not accepted is told so', async (t) => {
  const server = await startCallServer(t);
  closeDesk(server);
  const browser = await launch(t);
  const { sessionId } = keep(t, browser, await openAt(browser, ORIGIN));
  const read = (body) => browser.evaluate(sessionId, inPage(body));
  const until = async (body, ms = 30000) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const found = await read(body).catch(() => null);
      if (found) return found;
      await delay(100);
    }
    throw new Error(`Timed out: ${body}`);
  };

  const unknown = await until(NOTICE);
  assert.match(unknown, /This node has not accepted your account yet\./);
  assert.match(unknown, /Ask for access/);

  await read(`document.querySelector('#access-notice button').click();
    return true;`);
  await until(`const form = document.querySelector('#access-request');
    return Boolean(form) && !form.hidden;`);
  await read(`const form = document.querySelector('#access-request');
    form.elements.note.value = 'Ann from the office';
    form.requestSubmit();
    return true;`);

  const waiting = await until(`const text = (() => { ${NOTICE} })();
    return text?.includes('waits for an administrator') ? text : null;`);
  assert.match(waiting, /Your request for access waits for an administrator/);
  const { state, note } = await read(`return app.api.admission.state();`);
  assert.equal(state, 'requested');
  assert.equal(note, 'Ann from the office');
});
