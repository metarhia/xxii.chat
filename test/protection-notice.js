'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');

const { ORIGIN, launch, startCallServer, READY_SW: READY } = harness;

const USE = 'const { board, facts, Connection } = globalThis.probe;';

const BANNER = `document.querySelector('xxii-protection[data-view="notice"]')`;

const SHOWN = `
  const banner = ${BANNER};
  const shown = banner !== null && !banner.hidden && banner.offsetHeight > 0;
  return shown ? banner.textContent : '';
`;

const FACTS = `
  const hop = (fields) => ({
    link: 'websocket', network: true, encryption: 'tls',
    authenticated: 'certificate', name: 'example.com', loopback: false,
    route: '', fingerprints: null, remote: null, ...fields,
  });
  const facts = (fields) => ({
    version: 1,
    hops: [{ ...hop({ link: 'service-worker', network: false,
      encryption: 'none', authenticated: 'none', name: '' }) }, hop(fields)],
    endpoint: { state: 'off', code: '', role: '', sealing: '', peer: null,
      audience: '', binding: 'none', id: '' },
    ordinary: fields.encryption === 'none' ? 'none' : 'hop',
    selected: 'refused',
    intermediaries: 'unknown',
  });
  class Connection extends EventTarget {
    active = false;
    protection = null;
    #wrapped = new Map();
    on(name, listener) {
      const wrapped = (event) => listener(event.detail);
      this.#wrapped.set(listener, wrapped);
      this.addEventListener(name, wrapped);
    }
    off(name, listener) {
      this.removeEventListener(name, this.#wrapped.get(listener));
    }
    emit(name, detail) {
      this.dispatchEvent(new CustomEvent(name, { detail }));
    }
  }
  const { createProtectionBoard } = await import('/protection-board.js');
  const board = createProtectionBoard();
  const notice = document.createElement('xxii-protection');
  notice.id = 'probe';
  notice.board = board;
  document.body.append(notice);
  globalThis.probe = { board, facts, Connection };
`;

const PROBE = `
  const probe = document.querySelector('#probe');
  return {
    hidden: probe.hidden,
    label: probe.querySelector('.protection-label').textContent,
    warning: probe.querySelector('.protection-warning').hidden
      ? '' : probe.querySelector('.protection-warning').textContent,
    level: probe.dataset.level,
  };
`;

test('the app warns that its connection is not encrypted', async (t) => {
  await startCallServer(t);
  const browser = await launch(t);
  const { sessionId } = await harness.openAt(browser, `${ORIGIN}/`);
  const run = (body) => harness.run(browser, sessionId, body);
  const wait = (body) => harness.wait(browser, sessionId, body, 60000);
  await wait(READY);
  await wait(`return (${BANNER}?.textContent ?? '').includes('Unencrypted')`);
  const text = await run(SHOWN);
  const host = new URL(ORIGIN).host;
  assert.match(text, new RegExp(`^Unencrypted connection to ${host}`));
  const development = await run('return app.config.development;');
  assert.deepEqual(development, { origins: [] });
  const label = await run(`
    app.openSettings('about');
    return document.querySelector('#protection-status').textContent;
  `);
  assert.equal(label, `Server ${host}, identity not verified`);
  const page = await run('return document.body.innerText;');
  assert.doesNotMatch(page, /trusted server/i);
  const layout = await run(`
    const shell = document.querySelector('xxii-app').getBoundingClientRect();
    const bar = ${BANNER}.getBoundingClientRect();
    return { above: bar.bottom <= shell.top + 1, floor: shell.bottom,
      viewport: innerHeight };
  `);
  assert.equal(layout.above, true);
  assert.equal(layout.floor, layout.viewport);
});

test('a listed local development origin is not warned about', async (t) => {
  await startCallServer(t);
  const browser = await launch(t);
  const { sessionId } = await harness.openAt(browser, `${ORIGIN}/`);
  const run = (body) => harness.run(browser, sessionId, body);
  const wait = (body) => harness.wait(browser, sessionId, body, 60000);
  await wait(READY);
  await wait(`return (${BANNER}?.textContent ?? '').includes('Unencrypted')`);
  await run(`app.protection.configure({ origins: [location.origin] });`);
  assert.equal(await run(SHOWN), '');
  const unlisted = `app.protection.configure({ origins: ['http://example.com'] });`;
  await run(unlisted);
  assert.match(await run(SHOWN), /^Unencrypted connection to/);
  await run(`app.protection.configure({ origins: [location.origin] });`);
  assert.equal(await run(SHOWN), '');
  const level = await run(`return app.protection.describe('node').level;`);
  assert.equal(level, 'development');
});

test('the notice follows protection events and status changes', async (t) => {
  await startCallServer(t);
  const browser = await launch(t);
  const { sessionId } = await harness.openAt(browser, `${ORIGIN}/`);
  const run = (body) => harness.run(browser, sessionId, body);
  const wait = (body) => harness.wait(browser, sessionId, body, 60000);
  await wait(READY);
  await run(FACTS);
  const watch = `
    ${USE}
    const connection = new Connection();
    globalThis.probeConnection = connection;
    board.watch('node', connection, { kind: 'node', proxied: true });
    return true;
  `;
  await run(watch);
  const idle = await run(PROBE);
  assert.equal(idle.label, 'Not connected');
  assert.equal(idle.warning, '');

  const encrypted = `
    ${USE}
    probeConnection.emit('status', { connected: true,
      protection: facts({ name: 'node.example' }) });
    return true;
  `;
  await run(encrypted);
  const secure = await run(PROBE);
  assert.equal(secure.label, 'Server node.example, identity not verified');
  assert.equal(secure.warning, '');
  assert.equal(secure.level, 'basic');

  const plain = `
    ${USE}
    probeConnection.emit('protection', facts({ encryption: 'none',
      authenticated: 'none', name: 'node.example' }));
    return true;
  `;
  await run(plain);
  const warned = await run(PROBE);
  assert.match(warned.warning, /^Unencrypted connection to node.example/);
  assert.equal(warned.level, 'warning');

  const local = `
    ${USE}
    const protection = facts({ encryption: 'none', authenticated: 'none',
      name: 'localhost:8000', loopback: true });
    probeConnection.emit('status', { connected: true, protection });
    return true;
  `;
  await run(local);
  assert.match((await run(PROBE)).warning, /localhost:8000/);
  await run(`${USE} board.configure({ origins: ['http://localhost:8000'] });`);
  const exempt = await run(PROBE);
  assert.equal(exempt.warning, '');
  assert.equal(exempt.level, 'development');

  const remote = `
    ${USE}
    const protection = facts({ encryption: 'none', authenticated: 'none',
      name: 'localhost:8000', loopback: false });
    probeConnection.emit('status', { connected: true, protection });
    return true;
  `;
  await run(remote);
  assert.match((await run(PROBE)).warning, /localhost:8000/);

  await run(`probeConnection.emit('status', { connected: false });`);
  const closed = await run(PROBE);
  assert.equal(closed.warning, '');
  assert.equal(closed.label, 'Not connected');
});

const ACTIONS = `
  const probe = document.querySelector('#probe');
  const shown = [...probe.querySelectorAll('button')].filter(
    (button) => button.offsetParent !== null,
  );
  return shown.map((button) => button.dataset.act);
`;

test('a failed connection shows its code, Retry and Review', async (t) => {
  await startCallServer(t);
  const browser = await launch(t);
  const { sessionId } = await harness.openAt(browser, `${ORIGIN}/`);
  const run = (body) => harness.run(browser, sessionId, body);
  const wait = (body) => harness.wait(browser, sessionId, body, 60000);
  await wait(READY);
  await run(FACTS);
  await run(`
    ${USE}
    const failed = (code) => {
      const found = facts({});
      const endpoint = { ...found.endpoint, state: 'failed', code };
      return { ...found, endpoint };
    };
    const heard = [];
    const runs = [];
    const notice = document.querySelector('#probe');
    notice.addEventListener('xxii-protection-retry', (event) => {
      heard.push(['retry', event.detail]);
    });
    notice.addEventListener('xxii-protection-review', (event) => {
      heard.push(['review', event.detail.code]);
    });
    board.set('swarm:a', {
      protection: failed('EHANDSHAKE'), kind: 'swarm',
      retry: () => runs.push('run'),
    });
    globalThis.probe = { ...globalThis.probe, failed, heard, runs };
    return true;
  `);
  const blocked = await run(PROBE);
  assert.match(blocked.warning, /^Connection blocked \(EHANDSHAKE\)/);
  assert.equal(blocked.level, 'blocked');
  assert.deepEqual(await run(ACTIONS), ['retry']);
  await run(`document.querySelector('#probe [data-act="retry"]').click();`);
  assert.deepEqual(await run(`return globalThis.probe.runs;`), ['run']);
  assert.deepEqual(await run(`return globalThis.probe.heard;`), [
    ['retry', 'swarm:a'],
  ]);

  await run(`
    ${USE}
    board.remove('swarm:a');
    board.set('node', { protection: globalThis.probe.failed('EUNTRUSTED'),
      kind: 'node' });
  `);
  const untrusted = await run(PROBE);
  assert.match(untrusted.warning, /^Connection blocked \(EUNTRUSTED\)/);
  assert.deepEqual(await run(ACTIONS), ['review']);
  await run(`document.querySelector('#probe [data-act="review"]').click();`);
  const heard = await run(`return globalThis.probe.heard;`);
  assert.deepEqual(heard[1], ['review', 'EUNTRUSTED']);

  await run(`${USE} board.remove('node');`);
  assert.deepEqual(await run(ACTIONS), []);
  assert.equal((await run(PROBE)).hidden, true);
});

test('the safe area inset is applied once with the notice', async (t) => {
  await startCallServer(t);
  const browser = await launch(t);
  const { sessionId } = await harness.openAt(browser, `${ORIGIN}/`);
  const run = (body) => harness.run(browser, sessionId, body);
  const wait = (body) => harness.wait(browser, sessionId, body, 60000);
  await wait(READY);
  await wait(`return (${BANNER}?.textContent ?? '').includes('Unencrypted')`);
  await run(`
    const style = document.createElement('style');
    style.textContent = ':root { --safe-top: 20px; }';
    document.head.append(style);
  `);
  const insets = `
    const top = (node) => getComputedStyle(node).paddingTop;
    const sidebar = document.querySelector('.sidebar');
    const frame = document.querySelector('.app');
    return {
      bar: top(${BANNER}),
      sidebar: top(sidebar),
      inside: getComputedStyle(frame).getPropertyValue('--safe-top').trim(),
    };
  `;
  const shown = await run(insets);
  assert.deepEqual(shown, { bar: '20px', sidebar: '0px', inside: '0px' });
  await run(`app.protection.configure({ origins: [location.origin] });`);
  assert.equal(await run(SHOWN), '');
  const hidden = await run(insets);
  assert.equal(hidden.sidebar, '20px');
  assert.equal(hidden.inside, '20px');
});

test('a direct conversation says its encryption is end-to-end', async (t) => {
  await startCallServer(t);
  const browser = await launch(t);
  const { sessionId } = await harness.openAt(browser, `${ORIGIN}/`);
  const run = (body) => harness.run(browser, sessionId, body);
  const wait = (body) => harness.wait(browser, sessionId, body, 60000);
  await wait(READY);
  const info = await run(`
    const { pairFor } = await import('/pair.js');
    const peer = 'f'.repeat(64);
    const chat = app.chat;
    app.chat = pairFor(app.userId, peer);
    try {
      return app.chatDescription([]);
    } finally {
      app.chat = chat;
    }
  `);
  assert.equal(info, 'End-to-end encrypted; the server stores ciphertext');
});
