'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const kit = require('./fixtures/multi-device/files-kit.js');

const { bytesOf, sourceOf, createWorld, relay } = kit;

const CHUNK = 1024 * 1024;
const LENGTH = 2 * CHUNK + 777;
const ORIGIN = 'https://chat.example';

const request = (fileId, headers = {}, method = 'GET') =>
  new Request(`${ORIGIN}/protected-files/${fileId}/clip.mp4`, {
    method,
    headers,
  });

const serve = async (device, fileId, headers, method) => {
  const lib = await import('../application/static/file-playback.js');
  const req = request(fileId, headers, method);
  return lib.serveProtectedFile(req, new URL(req.url), device.files);
};

const prepare = async (mime = 'video/mp4', seed = 3) => {
  const world = await createWorld();
  const { a, b } = world;
  const bytes = bytesOf(LENGTH, seed);
  const added = await a.files.add({
    source: sourceOf(bytes),
    chunkSize: CHUNK,
    name: 'clip.mp4',
    mime,
    kind: 'video',
  });
  await a.files.reconcile();
  await relay(a, b);
  await b.files.reconcile();
  return { world, bytes, added };
};

test('a range request is answered from encrypted chunks', async () => {
  const { world, bytes, added } = await prepare();
  const { b } = world;
  const start = CHUNK - 10;
  const part = await serve(b, added.fileId, {
    Range: `bytes=${start}-${start + 99}`,
  });
  assert.equal(part.status, 206);
  assert.equal(
    part.headers.get('Content-Range'),
    `bytes ${start}-${start + 99}/${LENGTH}`,
  );
  const slice = Buffer.from(await part.arrayBuffer());
  assert.deepEqual(slice, Buffer.from(bytes.subarray(start, start + 100)));
  const view = (await b.files.list()).items[0];
  assert.equal(view.status, 'remote');
  const tail = await serve(b, added.fileId, { Range: 'bytes=-5' });
  assert.equal(tail.status, 206);
  const last = Buffer.from(await tail.arrayBuffer());
  assert.deepEqual(last, Buffer.from(bytes.subarray(LENGTH - 5)));
  const whole = await serve(b, added.fileId, {});
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get('Accept-Ranges'), 'bytes');
  assert.equal(whole.headers.get('Content-Type'), 'video/mp4');
  assert.equal(whole.headers.get('Content-Length'), `${LENGTH}`);
  const full = Buffer.from(await whole.arrayBuffer());
  assert.deepEqual(full, Buffer.from(bytes));
  const bad = await serve(b, added.fileId, { Range: `bytes=${LENGTH}-` });
  assert.equal(bad.status, 416);
  const head = await serve(b, added.fileId, {}, 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('Content-Length'), `${LENGTH}`);
});

test('lightweight streams files and only saves them on request', async () => {
  const { world, bytes, added } = await prepare();
  const { b } = world;
  await b.files.configure({ profile: 'lightweight', mode: 'full' });
  await b.files.reconcile();
  assert.equal((await b.files.list()).items[0].present, 0);
  const streamed = await serve(b, added.fileId, { Range: 'bytes=0-31' });
  assert.equal(streamed.status, 206);
  assert.deepEqual(
    Buffer.from(await streamed.arrayBuffer()),
    Buffer.from(bytes.subarray(0, 32)),
  );
  assert.equal((await b.files.list()).items[0].present, 0);
  const saved = await b.files.fetch({ fileId: added.fileId });
  assert.equal(saved.state, 'complete');
  assert.equal((await b.files.list()).items[0].status, 'complete');
});

test('missing content is pending and never corrupt', async () => {
  const { world, added } = await prepare();
  const { b, server } = world;
  server.online = false;
  const pending = await serve(b, added.fileId, { Range: 'bytes=0-10' });
  assert.equal(pending.status, 503);
  assert.equal(pending.headers.get('Retry-After'), '30');
  assert.equal(await pending.text(), 'File content is not available yet');
  server.online = true;
  server.tamper = (id, data) => {
    data[3] ^= 1;
    return data;
  };
  const corrupt = await serve(b, added.fileId, { Range: 'bytes=0-10' });
  assert.equal(corrupt.status, 503);
  server.tamper = null;
  b.files.kick();
  const fine = await serve(b, added.fileId, { Range: 'bytes=0-3' });
  assert.equal(fine.status, 206);
});

test('unknown, deleted and unsafe files are not served inline', async () => {
  const { world, added } = await prepare('text/html', 5);
  const { a, b } = world;
  const html = await serve(b, added.fileId, { Range: 'bytes=0-3' });
  assert.equal(html.headers.get('Content-Type'), 'application/octet-stream');
  assert.match(html.headers.get('Content-Disposition'), /^attachment/);
  assert.equal(html.headers.get('X-Content-Type-Options'), 'nosniff');
  const unknown = await serve(b, 'A'.repeat(22), {});
  assert.equal(unknown.status, 404);
  const lib = await import('../application/static/file-playback.js');
  assert.equal(lib.routeOf('/protected-files/short'), null);
  assert.equal(lib.routeOf('/recordings/x/y'), null);
  await a.files.remove({ fileId: added.fileId });
  await a.files.reconcile();
  await relay(a, b);
  await b.files.reconcile();
  const gone = await serve(b, added.fileId, {});
  assert.equal(gone.status, 404);
});

test('a body is served only when its authorizer returns true', async () => {
  const { world, bytes, added } = await prepare();
  const { a } = world;
  const lib = await import('../application/static/protected-file-bodies.js');
  const { store } = a.running.active();
  const bodies = lib.createProtectedFileBodies({
    storage: a.storage,
    scope: store.scope,
    userId: store.userId,
  });
  await bodies.open();
  const { view } = await a.files.describe(added.fileId);
  const attempt = (authorize) =>
    bodies.serve(view.manifestId, request(added.fileId), { authorize });
  for (const verdict of [1, 'true', {}, undefined, false]) {
    const denied = await attempt(async () => verdict);
    assert.equal(denied.status, 404, String(verdict));
  }
  const allowed = await attempt(async () => true);
  assert.equal(allowed.status, 200);
  const body = Buffer.from(await allowed.arrayBuffer());
  assert.deepEqual(body, Buffer.from(bytes));
});
