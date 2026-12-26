'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');

const { ORIGIN, launch, startCallServer, READY_SW: READY } = harness;

const HEADS = [
  { revision: 'a', origin: 'local', deleted: false, value: { title: 'mine' } },
  { revision: 'b', origin: 'remote', deleted: false, value: { title: 'old' } },
];

const FAKE = `
  const { createConflictCenter } = await import('/conflict-center.js');
  const heads = ${JSON.stringify(HEADS)};
  const state = {
    key: 'key-1',
    resolved: [],
    outcomes: [],
    present: true,
    offered: [
      { strategy: 'manual' },
      { strategy: 'prefer-local' },
      { strategy: 'prefer-remote' },
      { strategy: 'keep-both' },
    ],
  };
  const unit = {
    list: async () => ({
      items: state.present
        ? [{ id: 'doc-1', key: state.key, kept: false }] : [],
      cursor: null,
    }),
    describe: async () => state.present ? {
      conflict: {
        id: 'doc-1', entity: 'doc', scope: 'room', key: state.key,
        reason: 'conflict', stale: true, kept: false, since: 1, heads,
        base: { revision: 'z', value: { title: 'base', body: 'x' } },
        merged: { title: 'base', body: 'y' }, paths: [['title']],
      },
      offered: state.offered, saved: null, refused: null,
    } : null,
    resolve: async (request) => {
      state.resolved.push(request);
      const outcome = state.outcomes.shift();
      if (outcome) return outcome;
      state.present = false;
      return { status: 'resolved', head: 'h' };
    },
  };
  const center = createConflictCenter({ unit, report: () => {} });
  window.__conflicts = { state, center };
  return true;
`;

const TEXT = `
  const dialog = document.querySelector('xxii-conflict dialog');
  return dialog ? dialog.innerText : null;
`;

const submit = (index, extra = '') => `
  const dialog = document.querySelector('xxii-conflict dialog');
  dialog.querySelectorAll('input[name=strategy]')[${index}].click();
  ${extra}
  dialog.querySelector('form').requestSubmit();
  return true;
`;

test('the conflict dialog and remembered choices', async (t) => {
  await startCallServer(t, { XXII_PERSIST_PRIVATE_CIPHERTEXT: '0' });
  const browser = await launch(t);
  const { sessionId } = await harness.openAt(browser, `${ORIGIN}/`);
  const wait = (body) => harness.wait(browser, sessionId, body, 30000);
  const run = (body) => harness.run(browser, sessionId, body);
  await wait(READY);

  assert.deepEqual(await run('return await app.api.conflicts.list({});'), {
    items: [],
    cursor: null,
  });

  await run(FAKE);
  await run('await window.__conflicts.center.check(); return true;');
  const shown = (await run(TEXT)).replace(/[\u2068\u2069]/g, '');
  for (const part of [
    'Resolve a conflict',
    'The same fields changed in both versions',
    'Found after this device was away',
    'Version 1: This device',
    'mine',
    'Version 2: Another device',
    'old',
    'Merged automatically',
    'Still in conflict',
    'Keep this device version',
    'Keep the other version',
    'Keep both versions for now',
    'Edit the result by hand',
  ]) {
    assert.ok(shown.includes(part), part);
  }

  await run(
    submit(0, `dialog.querySelector('textarea').value = '{ not json';`),
  );
  assert.ok(
    (await run(TEXT))
      .replace(/[\u2068\u2069]/g, '')
      .includes('The result is not valid JSON'),
  );
  assert.equal(await run('return __conflicts.state.resolved.length;'), 0);

  const typed = `{"title":"typed","body":"y"}`;
  await run(submit(0, `dialog.querySelector('textarea').value = '${typed}';`));
  await wait('return __conflicts.state.resolved.length === 1;');
  const [manual] = await run('return __conflicts.state.resolved;');
  assert.equal(manual.key, 'key-1');
  assert.equal(manual.strategy, 'manual');
  assert.deepEqual(manual.value, JSON.parse(typed));
  await wait(`return document.querySelector('xxii-conflict') === null;`);

  const reopen = (key) => `
    const { state, center } = window.__conflicts;
    state.present = true;
    state.key = '${key}';
    await center.check();
    return true;
  `;
  await run(reopen('key-2'));
  await run(`
    __conflicts.state.outcomes.push({
      error: { code: 'EINVALID', message: 'Choice is ambiguous' },
    });
  `);
  await run(submit(1));
  await wait(
    `return document.querySelector('xxii-conflict dialog')
      ?.innerText.includes('This strategy is not offered for the conflict');`,
  );
  assert.equal(
    await run(`return document.querySelector('xxii-conflict dialog').open;`),
    true,
  );

  await run(`
    __conflicts.state.key = 'key-3';
  `);
  await run(submit(2));
  await wait(
    `return document.querySelector('xxii-conflict dialog')
      ?.innerText.includes('The conflict changed. Review it again.');`,
  );
  assert.equal(await run('return __conflicts.state.resolved.length;'), 2);
  await run(submit(2, `dialog.querySelector('input[name=remember]').click();`));
  await wait('return __conflicts.state.resolved.length === 3;');
  const resolved = await run('return __conflicts.state.resolved;');
  assert.deepEqual(
    resolved.slice(1).map(({ key, strategy }) => [key, strategy]),
    [
      ['key-2', 'prefer-local'],
      ['key-3', 'prefer-remote'],
    ],
  );
  await wait(`
    const { preferences } = await import('/preferences.js');
    return preferences.getItem('xxii:conflicts:doc') !== null;
  `);
  const remembered = await run(`
    const { preferences } = await import('/preferences.js');
    return preferences.getItem('xxii:conflicts:doc');
  `);
  assert.equal(remembered, '{"strategy":"prefer-remote"}');

  await run(reopen('key-4'));
  await run(`document.querySelector('xxii-conflict .conflict-later').click();`);
  await wait(`return document.querySelector('xxii-conflict') === null;`);
  await run('await __conflicts.center.check(); return true;');
  assert.equal(await run(TEXT), null);

  await run(`
    __conflicts.state.offered = [];
    __conflicts.state.key = 'key-5';
    await __conflicts.center.check();
    return true;
  `);
  const authority = (await run(TEXT)).replace(/[\u2068\u2069]/g, '');
  assert.ok(authority.includes('Only the authority of this collection'));
  assert.equal(
    await run(`return document.querySelector('xxii-conflict .confirm-action')
      .disabled;`),
    true,
  );
  await run('__conflicts.center.close(); return true;');

  await run(`app.settings.open('conflicts'); return true;`);
  await wait(
    `return app.settings.isOpen && app.settings.section === 'conflicts';`,
  );
  await wait(
    `return document.querySelector('#conflict-rows [data-entity="doc"]')
      !== null;`,
  );
  assert.equal(
    await run(`return document.querySelector(
      '#conflict-rows [data-entity="doc"] select').value;`),
    'prefer-remote',
  );
  await run(`
    const select = document.querySelector(
      '#conflict-rows [data-entity="doc"] select');
    select.value = 'manual';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  `);
  await wait(`return JSON.parse((await import('/preferences.js'))
    .preferences.getItem('xxii:conflicts:doc')).strategy === 'manual';`);
  await run(`document.querySelector('[data-action="forget"]').click();`);
  await wait(
    `return document.querySelector('#conflict-empty').hidden === false;`,
  );
  assert.equal(
    await run(`return (await import('/preferences.js'))
      .preferences.getItem('xxii:conflicts:doc');`),
    null,
  );
});
