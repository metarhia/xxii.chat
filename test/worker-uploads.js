'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { Server } = require('metacom');
const { open, Permissions, registerStorage } = require('globalstorage');
const harness = require('./harness.js');

const STATIC = path.join(__dirname, '..', 'application', 'static');
const WORKER = path.join(__dirname, 'fixtures', 'upload-worker.mjs');
const RULES = [{ namespace: 'media', read: true, write: true }];
const METHODS = {
  release: 'public',
  manifest: 'public',
  prepare: 'public',
  readRanges: 'public',
  writeRanges: 'public',
  finish: 'public',
};

const serve = async (t) => {
  const page = http.createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    if (pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html' });
      return void response.end('<!doctype html><body></body>');
    }
    const file =
      pathname === '/worker.js' ? WORKER : path.join(STATIC, pathname);
    const body = await fs.readFile(file).catch(() => null);
    response.writeHead(body === null ? 404 : 200, {
      'content-type': 'text/javascript',
    });
    response.end(body);
  });
  page.listen(0, '127.0.0.1');
  await once(page, 'listening');
  harness.defer(t, () => page[Symbol.asyncDispose](), 'servers');
  return `http://127.0.0.1:${page.address().port}/`;
};

const start = async (t) => {
  const server = new Server(
    { console },
    {
      host: '127.0.0.1',
      port: 0,
      protocol: 'http',
      generateId: randomUUID,
      maxUnclaimedStreams: 1,
    },
  );
  await server.listen();
  const storage = await open({ memory: true });
  const permissions = new Permissions();
  const service = registerStorage(server, storage, {
    permissions,
    methods: METHODS,
  });
  harness.defer(
    t,
    async () => {
      await service.close();
      await server.close();
      await storage.close();
    },
    'servers',
  );
  const calls = [];
  server.register('video', {
    echo: async ({ id }, { client }) => {
      calls.push(id);
      const parts = [];
      for await (const part of client.getStream(id)) parts.push(part);
      return Buffer.concat(parts).toString();
    },
    check: () => {
      calls.push('check');
      return true;
    },
  });
  const { port } = server.httpServer.address();
  return { port, storage, calls, token: permissions.grant(RULES) };
};

test('a tab uploads to its worker and node after restore fails', async (t) => {
  const { port, storage, calls, token } = await start(t);
  const browser = await harness.launch(t);
  const url = await serve(t);
  const { sessionId } = await harness.openTab(browser);
  await browser.request('Page.navigate', { url }, sessionId);
  await harness.waitHref(browser, sessionId, url);
  await harness.untilLoaded(browser, sessionId);
  const run = (body) =>
    browser.evaluate(sessionId, `(async () => { ${body} })()`);
  const failure = await run(`
    const script = '/worker.js?port=${port}';
    await navigator.serviceWorker.register(script, { type: 'module' });
    const { active: worker } = await navigator.serviceWorker.ready;
    const { Metacom } = await import('/metacom.js');
    const options = { worker, callTimeout: 5000 };
    window.client = await Metacom.connect(location.origin, options);
    const held = client.call('video', 'check', {}).catch((error) => error.code);
    await client.call('control', 'fail', {});
    return held;
  `);
  assert.equal(failure, 503);
  assert.deepEqual(calls, []);

  const result = await run(`
    const { holdFile } = await import('/file-client.js');
    const { bindStudioStore, addAsset } = await import('/studio-storage.js');
    const { bindRecordingStore } = await import('/recording-client.js');
    const { RecordingWriter } = await import('/recorder.js');
    await client.load('protectedfiles', 'recordingstore', 'studiostore');
    const chat = 'chat';
    const hold = (value) => holdFile(client, new Blob([value]), { chat });
    await client.call('control', 'lock', {});
    const code = await hold('locked').catch((error) => error.code);
    await client.call('control', 'unlock', {});
    const { local } = await hold('local file');
    bindRecordingStore(client);
    const sound = new Blob(['sound']);
    const size = await new RecordingWriter().write('test', sound, 1);
    bindStudioStore(client);
    const file = new File(['asset data'], 'a.png', { type: 'image/png' });
    const { assets, finish } = await addAsset('me', file);
    finish();
    return { code, local, size, assets: [...assets.keys()] };
  `);
  assert.deepEqual(result, {
    code: 503,
    local: 'local file',
    size: 5,
    assets: ['asset data'],
  });
  assert.deepEqual(calls, []);
  const echo = await run(`
    const { sendBlob } = await import('/files.js');
    const post = (id) =>
      client.call('video', 'echo', { id }, { streams: [id] });
    return sendBlob(client, new Blob(['to the node']), post);
  `);
  assert.equal(echo, 'to the node');
  assert.equal(calls.length, 1);

  const length = 256 * 1024 + 7;
  const ref = await run(`
    const { open, Permissions } = await import('/globalstorage.js');
    const local = await open({ memory: true });
    try {
      const draft = await local.binary.open({ namespace: 'media' });
      const bytes = Uint8Array.from({ length: ${length} }, (_, i) => i % 251);
      await draft.write(bytes, 0);
      const ref = await draft.seal();
      await draft.close();
      const access = Permissions.local(${JSON.stringify(RULES)});
      const token = ${JSON.stringify(token)};
      await local.sync.upload(ref, { connection: client, token, access });
      return ref;
    } finally {
      await local.close();
      client.close();
    }
  `);
  const reader = await storage.binary.openSealed(ref);
  try {
    const bytes = Uint8Array.from({ length }, (_, i) => i % 251);
    assert.deepEqual(await reader.read(0, length), bytes);
  } finally {
    await reader.close();
  }
});
