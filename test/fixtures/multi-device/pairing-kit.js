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

const PERSONAL_READY = `const state = await app.api.personal.state();
  return state.state === 'ready';`;

const installation = async (t, browser, peer) => {
  const browserContextId = await harness.newContext(t, browser);
  const open = async (url, source = '') => {
    const { sessionId } = await harness.openTab(browser, browserContextId);
    const seed = `localStorage.setItem('xxii:peer', '${peer}');`;
    const script = { source: `${seed}\n${source}` };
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
  const openMember = async () => {
    const side = make(await open(`${ORIGIN}/`));
    await side.wait(READY, 60000);
    await harness.acceptPerson(browser, side.tab);
    await harness.openChat(browser, side.tab, await harness.general());
    return side;
  };
  const openPage = async (url, source) => make(await open(url, source));
  return { open: openPage, openMember, make };
};

const DIALOG = `document.querySelector('xxii-pairing')`;

const click = (part) =>
  `const node = ${DIALOG}.querySelector('${part}');
   if (!node) throw new Error('missing ${part}');
   node.click(); return true;`;

const typeInto = (part, value) =>
  `const node = ${DIALOG}?.querySelector('${part}');
   if (!node) return false;
   node.value = ${JSON.stringify(value)};
   node.dispatchEvent(new Event('input', { bubbles: true }));
   return true;`;

const codeOf = async (side) => {
  const code = await side.wait(
    `const node = ${DIALOG}?.querySelector('.pairing-review .pairing-code');
    return node?.textContent.replace(/\\D/g, '');`,
  );
  assert.match(code, /^\d{8}$/);
  return code;
};

const submitApproval = async (side, code, minRevision = 0) => {
  const { proof, disabled } = await side.wait(
    `const panel = ${DIALOG};
    const input = panel?.querySelector('[data-p="sas"]');
    const control = panel?.querySelector('[data-act="approve"]');
    if (!input || !control) return false;
    if (!panel.querySelector('.pairing-code')) return false;
    if (Number(control.dataset.mergeRevision) < ${minRevision}) return false;
    input.value = ${JSON.stringify(code)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (control.disabled) return { disabled: true };
    let proof = null;
    const capture = (event) => { proof = event.detail; };
    panel.addEventListener('xxii-pairing-approve', capture, { once: true });
    control.click();
    panel.removeEventListener('xxii-pairing-approve', capture);
    return { proof };`,
    60000,
  );
  assert.ok(!disabled, 'Approval is disabled');
  assert.equal(proof?.sas, code, 'the review submits the entered SAS');
  assert.ok(Number.isInteger(proof.rev) && proof.rev > 0);
  return proof;
};

const approve = async (side, other) => {
  const code = await codeOf(other);
  const proof = await submitApproval(side, code);
  const result = await side.wait(`const { flow } = await app.api.link.state();
    if (flow?.approved || flow?.mergeRevision > ${proof.mergeRevision}) {
      return flow;
    }`);
  if (result.approved) return;
  await submitApproval(side, code, result.mergeRevision);
  await side.wait(
    `return (await app.api.link.state()).flow?.approved === true;`,
  );
};

const isUser = (userId) =>
  `return (await app.identity.identity()).userId === '${userId}';`;

const isUpstream = (userId) => `const up = await app.api.identity.upstream();
  return up.state === 'authenticated' && up.userId === '${userId}';`;

const inviteLink = async (admin) => {
  await admin.run(`app.openPairing('link'); return true;`);
  return admin.wait(`const link = ${DIALOG}?.querySelector('[data-p="link"]');
    return link?.value.includes('#pair=') && link.value;`);
};

const linkByUrl = async (admin, device, userId) => {
  const text = await inviteLink(admin);
  const joiner = await device.open(text);
  await joiner.wait(READY, 60000);
  await joiner.wait(`return ${DIALOG}?.isOpen === true;`);
  await joiner.run(click('[data-act="join"]'));
  await approve(joiner, admin);
  await approve(admin, joiner);
  await joiner.wait(isUser(userId), 60000);
  await joiner.wait(isUpstream(userId), 60000);
  return joiner;
};

const noteId = (target) => `saved-messages:${target}`;

const note = (side, target, text) =>
  side.run(`return app.api.personal.mutate({
    entity: 'saved-messages', target: ${JSON.stringify(noteId(target))},
    fields: { on: true, key: ${JSON.stringify(target)},
      text: ${JSON.stringify(text)} } });`);

const seen = (target, text) =>
  `const read = await app.api.personal.query({ entity: 'saved-messages',
    target: ${JSON.stringify(noteId(target))} });
  return read.items[0]?.value?.text === ${JSON.stringify(text)};`;

const userOf = (side) =>
  side.run(`const found = await app.identity.identity();
    return { userId: found.userId, deviceId: found.deviceId,
      enrolled: found.enrolled };`);

module.exports = {
  PEERS,
  READY,
  PERSONAL_READY,
  DIALOG,
  installation,
  click,
  typeInto,
  codeOf,
  submitApproval,
  approve,
  isUser,
  isUpstream,
  inviteLink,
  linkByUrl,
  noteId,
  note,
  seen,
  userOf,
};
