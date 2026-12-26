'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const kit = require('./fixtures/files-kit.js');

const { DIRECT, OPEN, MIB, bytesOf, createDevice, createNode } = kit;

const ORIGIN = 'https://chat.example';
const BLOB = 'ab'.repeat(32);
const LENGTH = 2 * MIB + 777;

const load = () => import('../application/static/file-playback.js');

const requestOf = (path, headers = {}, method = 'GET') =>
  new Request(`${ORIGIN}${path}`, { method, headers });

const serve = async (service, path, headers, method) => {
  const { serveProtectedFile } = await load();
  const request = requestOf(path, headers, method);
  return serveProtectedFile(request, new URL(request.url), service);
};

const fakeService = (view, chunks = [new Uint8Array(view.length)]) => ({
  ranges: [],
  describe: async () => view,
  async *range(route, start, end) {
    this.ranges.push({ route, start, end });
    for (const chunk of chunks) yield chunk;
  },
});

test('a file url keeps the chat and the type', async () => {
  const { fileUrlOf, routeOf, isProtectedFileUrl } = await load();
  const path = fileUrlOf(BLOB, 'a b.mp4', DIRECT, 'video/mp4');
  const url = new URL(path, ORIGIN);
  assert.equal(isProtectedFileUrl(url, ORIGIN), true);
  assert.equal(
    isProtectedFileUrl(new URL(path, 'https://x.test'), ORIGIN),
    false,
  );
  assert.deepEqual(routeOf(url), {
    chat: DIRECT,
    blob: BLOB,
    name: 'a b.mp4',
    mime: 'video/mp4',
    size: 0,
    operation: '',
  });
  const op = 'A'.repeat(22);
  const sized = new URL(fileUrlOf(BLOB, 'a', OPEN, '', 42, op), ORIGIN);
  assert.equal(routeOf(sized).size, 42);
  assert.equal(routeOf(sized).operation, op);
  const empty = new URL(fileUrlOf(BLOB, '', OPEN, ''), ORIGIN);
  assert.equal(empty.searchParams.get('type'), '');
  assert.equal(routeOf(empty).name, 'file');
  const broken = new URL(`/protected-files/${BLOB}/%E0?chat=${OPEN}`, ORIGIN);
  assert.equal(routeOf(broken).name, 'file');
  assert.equal(routeOf(new URL(`/protected-files/${BLOB}`, ORIGIN)), null);
  assert.equal(routeOf(new URL('/protected-files/12?chat=x', ORIGIN)), null);
});

test('media plays inline, other files are downloaded', async () => {
  const { fileUrlOf } = await load();
  const video = fakeService({ name: 'c.mp4', mime: 'video/mp4', length: 4 });
  const path = fileUrlOf(BLOB, 'c.mp4', DIRECT, 'video/mp4');
  const inline = await serve(video, path);
  assert.equal(inline.status, 200);
  assert.equal(inline.headers.get('Content-Type'), 'video/mp4');
  assert.equal(inline.headers.get('Content-Disposition'), null);
  assert.equal(inline.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(inline.headers.get('Content-Security-Policy'), 'sandbox');
  assert.equal(inline.headers.get('Accept-Ranges'), 'bytes');
  assert.equal((await inline.arrayBuffer()).byteLength, 4);
  const saved = await serve(video, `${path}&download`);
  assert.equal(saved.headers.get('Content-Type'), 'application/octet-stream');
  assert.match(saved.headers.get('Content-Disposition'), /attachment/);
  await saved.body.cancel();
  const page = fakeService({ name: 'x.html', mime: 'text/html', length: 4 });
  const html = await serve(page, fileUrlOf(BLOB, 'x.html', OPEN, 'text/html'));
  assert.equal(html.headers.get('Content-Type'), 'application/octet-stream');
  await html.body.cancel();
});

test('a range is answered with its bounds', async () => {
  const { fileUrlOf } = await load();
  const view = { name: 'c.mp4', mime: 'video/mp4', length: 1000 };
  const service = fakeService(view, [new Uint8Array(100)]);
  const path = fileUrlOf(BLOB, 'c.mp4', DIRECT, 'video/mp4');
  const part = await serve(service, path, { Range: 'bytes=100-199' });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('Content-Range'), 'bytes 100-199/1000');
  assert.equal(part.headers.get('Content-Length'), '100');
  await part.arrayBuffer();
  assert.deepEqual(
    service.ranges.map(({ start, end }) => [start, end]),
    [[100, 200]],
  );
  const head = await serve(service, path, {}, 'HEAD');
  assert.equal(head.headers.get('Content-Length'), '1000');
  assert.equal(service.ranges.length, 1);
  const outside = await serve(service, path, { Range: 'bytes=5000-' });
  assert.equal(outside.status, 416);
  assert.equal(outside.headers.get('Content-Range'), 'bytes */1000');
});

test('a ranged HEAD reads the manifest without keeping the file', async (t) => {
  const { fileUrlOf } = await load();
  const lib = await kit.load();
  const node = createNode(lib);
  const device = await createDevice(lib, { node });
  t.after(device.close);
  const file = await node.putFile(OPEN, bytesOf(5000));
  const { blob, name, mime, size, operation } = file;
  const path = fileUrlOf(blob, name, OPEN, mime, size, operation);
  const headers = { Range: 'bytes=-100' };
  const head = await serve(device.service, path, headers, 'HEAD');
  assert.equal(head.status, 206);
  assert.equal(head.headers.get('Content-Range'), 'bytes 4900-4999/5000');
  assert.equal(head.headers.get('Content-Length'), '100');
  assert.equal(head.body, null);
  const state = await device.service.api.state();
  assert.deepEqual(state.active, []);
  assert.equal(state.bytes, 0);
  assert.deepEqual(node.reads, [{ chat: OPEN, id: blob, operation }]);
});

test('an unknown or unreadable file is not found or retried', async () => {
  const { fileUrlOf } = await load();
  const path = fileUrlOf(BLOB, 'c.mp4', DIRECT, 'video/mp4');
  const missing = {
    describe: async () => {
      throw new Error('file/no-key');
    },
  };
  assert.equal((await serve(missing, path)).status, 404);
  assert.equal((await serve(null, path)).status, 404);
  assert.equal((await serve(missing, `/protected-files/${BLOB}`)).status, 404);
  const view = { name: 'c.mp4', mime: 'video/mp4', length: 10 };
  const failing = {
    describe: async () => view,
    range: () => ({
      next: async () => {
        throw new Error('away');
      },
      return: async () => ({ done: true }),
    }),
  };
  const later = await serve(failing, path);
  assert.equal(later.status, 503);
  assert.equal(later.headers.get('Retry-After'), '30');
});

test('a file whose manifest has not arrived yet is retried', async (t) => {
  const { fileUrlOf } = await load();
  const lib = await kit.load();
  const node = createNode(lib);
  const device = await createDevice(lib, { node });
  t.after(device.close);
  const file = await node.putFile(OPEN, bytesOf(5000));
  const { blob, name, mime, size, operation } = file;
  const path = fileUrlOf(blob, name, OPEN, mime, size, operation);
  node.online = false;
  const waiting = await serve(device.service, path);
  assert.equal(waiting.status, 503);
  assert.equal(waiting.headers.get('Retry-After'), '30');
  node.online = true;
  assert.equal((await serve(device.service, path)).status, 200);
});

test('a file the node lost is gone, one of a new entry is not', async (t) => {
  const { fileUrlOf } = await load();
  const lib = await kit.load();
  const node = createNode(lib);
  let isStored = true;
  const options = { node, isStored: async () => isStored };
  const device = await createDevice(lib, options);
  t.after(device.close);
  const operation = 'A'.repeat(22);
  node.name(OPEN, operation, { blob: BLOB, key: '' });
  const path = fileUrlOf(BLOB, 'f', OPEN, 'image/png', 5000, operation);
  const statusOf = async () => (await serve(device.service, path)).status;
  assert.equal(await statusOf(), 404);
  isStored = false;
  assert.equal(await statusOf(), 503);
  isStored = true;
  node.online = false;
  assert.equal(await statusOf(), 503);
  node.online = true;
  assert.equal(await statusOf(), 404);
});

test('a sealed video is played across its chunks', async (t) => {
  const { fileUrlOf } = await load();
  const lib = await kit.load();
  const node = createNode(lib);
  const author = await createDevice(lib, { node });
  t.after(() => author.close());
  const bytes = bytesOf(LENGTH, 3);
  const meta = { name: 'clip.mp4', mime: 'video/mp4' };
  const { item, opId } = await kit.send(lib, author, DIRECT, bytes, meta);
  const viewer = await createDevice(lib, { node });
  t.after(() => viewer.close());
  const { blob, name, mime } = item;
  const path = fileUrlOf(blob, name, DIRECT, mime, 0, opId);
  const start = MIB - 10;
  const end = MIB + 9;
  const range = { Range: `bytes=${start}-${end}` };
  const part = await serve(viewer.service, path, range);
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('Content-Type'), 'video/mp4');
  const got = new Uint8Array(await part.arrayBuffer());
  assert.deepEqual(got, bytes.subarray(start, end + 1));
  const whole = await serve(viewer.service, path);
  const all = new Uint8Array(await whole.arrayBuffer());
  assert.equal(all.length, LENGTH);
  assert.deepEqual(all, bytes);
});

test('a cached open chat picture is served from the disk', async (t) => {
  const { fileUrlOf } = await load();
  const lib = await kit.load();
  const node = createNode(lib);
  const device = await createDevice(lib, { node });
  t.after(() => device.close());
  const bytes = bytesOf(5000, 4);
  const route = await node.putFile(OPEN, bytes);
  const { blob } = route;
  assert.deepEqual(await device.service.fetch(route), { state: 'complete' });
  node.online = false;
  const { operation } = route;
  const path = fileUrlOf(blob, 'p.png', OPEN, 'image/png', 0, operation);
  const part = await serve(device.service, path, { Range: 'bytes=10-19' });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('Content-Type'), 'image/png');
  assert.equal(part.headers.get('Content-Security-Policy'), 'sandbox');
  const got = new Uint8Array(await part.arrayBuffer());
  assert.deepEqual(got, bytes.subarray(10, 20));
});

test('the worker names a download even on a navigation', async () => {
  const { fileUrlOf } = await load();
  const name = 'photo 1.png';
  const mime = 'image/png';
  const service = fakeService({ name, mime, length: 4 });
  const path = fileUrlOf(BLOB, name, DIRECT, mime, 4, 'A'.repeat(22));
  const saved = await serve(service, `${path}&download=1`);
  const disposition = saved.headers.get('Content-Disposition');
  assert.match(disposition, /^attachment; filename="photo 1.png"/);
  assert.equal((await saved.arrayBuffer()).byteLength, 4);
});
