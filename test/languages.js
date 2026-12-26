'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');

const { launch, startCallServer, READY_SW: READY } = harness;

const SECTIONS = [
  'profile',
  'appearance',
  'notifications',
  'media',
  'network',
  'access',
  'periods',
  'recordings',
  'streaming',
  'storage',
  'conflicts',
  'security',
  'shortcuts',
  'about',
];

const PASSWORD = 'correct horse battery';
const LOCKED = `return document.querySelector('.lock-screen') !== null;`;
const UNLOCK = `
  const screen = document.querySelector('.lock-screen');
  screen.querySelector('.lock-password').value = '${PASSWORD}';
  screen.querySelector('.lock-unlock').click();
  return true;
`;

const SCREEN = `
  const root = document.documentElement;
  const walker = document.createTreeWalker(document.body, 4);
  const keys = [];
  let arabic = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.data.trim();
    if (/^[a-z]+(\\.[A-Za-z0-9]+){2,}$/.test(text)) keys.push(text);
    if (/[\u0600-\u06ff]/.test(text)) arabic++;
  }
  const named = document.querySelectorAll('[aria-label], [title]');
  for (const element of named) {
    const label = element.getAttribute('aria-label') ?? element.title;
    if (/^[a-z]+(\\.[A-Za-z0-9]+){2,}$/.test(label)) keys.push(label);
  }
  const overflow = root.scrollWidth - root.clientWidth;
  return { keys, arabic: arabic > 0, overflow: overflow > 1 };
`;

test('Arabic layout and a language switch', { timeout: 240000 }, async (t) => {
  await startCallServer(t);
  const browser = await launch(t);
  const { sessionId } = await harness.openAs(t, browser, '');
  const run = (body) => harness.run(browser, sessionId, body);
  const wait = (body, ms) => harness.wait(browser, sessionId, body, ms);

  await wait(`return document.documentElement.lang === 'en';`);
  assert.equal(await run(`return document.documentElement.dir;`), 'ltr');

  await run(`app.openSettings('appearance'); return true;`);
  await wait(
    `return document.querySelector('[data-appearance=language]') !== null;`,
  );
  await run(
    `const select = document.querySelector('[data-appearance=language]');
    select.value = 'ar';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;`,
  );
  await wait(`return document.documentElement.lang === 'ar';`, 30000);
  await wait(READY, 30000);
  assert.equal(await run(`return document.documentElement.dir;`), 'rtl');
  await run(`app.openSettings('appearance'); return true;`);
  await wait(
    `return document.querySelector('[data-section=appearance]') !== null;`,
  );
  assert.equal(
    await run(
      `return document.querySelector(
        '[data-section=appearance] .sidebar-row-label',
      ).textContent;`,
    ),
    'المظهر',
  );
  for (const section of SECTIONS) {
    await run(`app.openSettings('${section}'); return true;`);
    await wait(`return app.settings.section === '${section}';`);
    assert.deepEqual(
      await run(SCREEN),
      { keys: [], arabic: true, overflow: false },
      section,
    );
  }
  await run(`app.closeSettings(); return true;`);
  await wait(`return !app.settings.isOpen;`);
  assert.deepEqual(await run(SCREEN), {
    keys: [],
    arabic: true,
    overflow: false,
  });
  assert.equal(
    await run(
      `const sidebar = document.querySelector('xxii-chat-sidebar');
      return sidebar.getBoundingClientRect().left >= window.innerWidth;`,
    ),
    true,
  );
  assert.match(
    await run(
      `return document.querySelector('xxii-chat-composer textarea')
        .placeholder;`,
    ),
    /[\u0600-\u06ff]/,
  );
  await run(`await app.session.enable('${PASSWORD}'); return true;`);
  await run(`app.session.lock(); return true;`);
  await harness.untilLoaded(browser, sessionId);
  await wait(LOCKED, 60000);
  assert.deepEqual(
    await run(
      `const { lang, dir } = document.documentElement;
      const { textContent } = document.querySelector('.lock-screen');
      return [lang, dir, /[\u0600-\u06ff]/.test(textContent)];`,
    ),
    ['ar', 'rtl', true],
  );
  await run(UNLOCK);
  await wait(READY, 60000);
  await run(`await app.session.disable('${PASSWORD}'); return true;`);
  await run(`app.openSettings('appearance'); return true;`);
  await wait(
    `return document.querySelector('[data-appearance=language]') !== null;`,
  );
  await run(
    `const select = document.querySelector('[data-appearance=language]');
    select.value = 'en';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;`,
  );
  await wait(`return document.documentElement.lang === 'en';`, 30000);
  await wait(READY, 30000);
  assert.equal(await run(`return document.documentElement.dir;`), 'ltr');
  await run(`app.openSettings('appearance'); return true;`);
  await wait(
    `return document.querySelector('[data-section=appearance]') !== null;`,
  );
  assert.equal(
    await run(
      `return document.querySelector(
        '[data-section=appearance] .sidebar-row-label',
      ).textContent;`,
    ),
    'Appearance',
  );
  assert.deepEqual(browser.errors, []);
});
