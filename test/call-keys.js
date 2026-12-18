'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

const harness = require('./harness.js');

const { launch, front, CALL_FLAGS, JOIN, JOINED } = harness;

const CTRL = 2;
const ALT = 1;
const CODES = {
  d: { code: 'KeyD', vk: 68 },
  e: { code: 'KeyE', vk: 69 },
  h: { code: 'KeyH', vk: 72 },
  f: { code: 'KeyF', vk: 70 },
  ' ': { code: 'Space', vk: 32 },
};

const until = harness.waitFront;

const press = async (browser, session, key, options = {}) => {
  const modifiers = options.modifiers ?? 0;
  const known = CODES[key] ?? { code: options.code, vk: options.vk };
  const base = {
    key,
    code: known.code,
    windowsVirtualKeyCode: known.vk,
    nativeVirtualKeyCode: known.vk,
    modifiers,
  };
  const text = options.text ?? '';
  const down = { ...base, type: text ? 'keyDown' : 'rawKeyDown' };
  if (text) down.text = text;
  await browser.request('Input.dispatchKeyEvent', down, session);
  if (options.hold) return;
  await browser.request(
    'Input.dispatchKeyEvent',
    { ...base, type: 'keyUp' },
    session,
  );
};

const release = (browser, session, key) => {
  const known = CODES[key];
  const base = {
    key,
    code: known.code,
    windowsVirtualKeyCode: known.vk,
    nativeVirtualKeyCode: known.vk,
    type: 'keyUp',
  };
  return browser.request('Input.dispatchKeyEvent', base, session);
};

const state = (browser, session) =>
  harness.run(
    browser,
    session,
    `const media = app.callStage.media;
    return {
      mic: media.micOn,
      camera: media.cameraOn,
      hand: app.callStage.isHandRaised(),
      held: app.callStage.talk.held,
    };`,
  );

test(
  'call keyboard: shortcuts and push to talk',
  { timeout: 240000 },
  async (t) => {
    const general = JSON.stringify(await harness.general());
    await harness.startCallServer(t);
    const browser = await launch(t, CALL_FLAGS);
    const session = await harness.openPerson(t, browser, 'alex');
    const run = (body) => harness.run(browser, session, body);
    const check = (expected) => until(browser, session, expected);
    await run(`app.selectChat(${general}); await app.startCall(${general});
      return true;`);
    await front(browser, session);
    await run(JOIN);
    await check(JOINED);
    await check(`return app.callStage.mode === 'call' &&
      app.callStage.media.micOn === true;`);
    const key = (name, options) => press(browser, session, name, options);

    await key('d', { modifiers: CTRL });
    await check('return app.callStage.media.micOn === false;');
    await key('d', { modifiers: CTRL });
    await check('return app.callStage.media.micOn === true;');
    await key('e', { modifiers: CTRL });
    await check('return app.callStage.media.cameraOn === false;');
    await key('e', { modifiers: CTRL });
    await check('return app.callStage.media.cameraOn === true;');
    await key('h', { modifiers: CTRL | ALT });
    await check('return app.callStage.isHandRaised() === true;');
    await key('h', { modifiers: CTRL | ALT });
    await check('return app.callStage.isHandRaised() === false;');
    await key('h', { modifiers: CTRL });
    await delay(300);
    assert.equal((await state(browser, session)).hand, false);

    await run(`chatComposer.input.focus(); return true;`);
    await key('d', { modifiers: CTRL });
    await check('return app.callStage.media.micOn === false;');
    await key(' ', { text: ' ' });
    await key('f', { text: 'f' });
    await delay(300);
    const typed = await run(`return {
      value: chatComposer.input.value,
      mic: app.callStage.media.micOn,
      full: document.fullscreenElement === null,
      held: app.callStage.talk.held,
    };`);
    assert.equal(typed.value, ' f');
    assert.equal(typed.mic, false);
    assert.equal(typed.full, true);
    assert.equal(typed.held, false);
    await run(`chatComposer.input.value = ''; chatComposer.input.blur();
      return true;`);

    await key(' ', { text: ' ', hold: true });
    await check('return app.callStage.media.micOn === true;');
    await key(' ', { text: ' ', hold: true });
    assert.equal((await state(browser, session)).held, true);
    await release(browser, session, ' ');
    await check('return app.callStage.media.micOn === false;');
    assert.equal((await state(browser, session)).held, false);

    await key(' ', { text: ' ', hold: true });
    await check('return app.callStage.media.micOn === true;');
    await run(`window.dispatchEvent(new Event('blur')); return true;`);
    await check('return app.callStage.media.micOn === false;');
    await release(browser, session, ' ');
    await delay(200);
    assert.equal((await state(browser, session)).mic, false);

    await key(' ', { text: ' ', hold: true });
    await check('return app.callStage.media.micOn === true;');
    await key('d', { modifiers: CTRL });
    await check('return app.callStage.media.micOn === false;');
    await release(browser, session, ' ');
    await delay(200);
    assert.equal((await state(browser, session)).mic, false);
    await key('d', { modifiers: CTRL });
    await check('return app.callStage.media.micOn === true;');
  },
);
