'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const kit = require('./fixtures/files-kit.js');

const ORIGIN = 'https://x.test';
const OPEN = `chat:open:${'A'.repeat(22)}`;
const OPERATION = `${'E'.repeat(21)}A`;

const load = async () => {
  const [watch, viewer, manifest, chunks, details, links, canonical, ids] =
    await Promise.all([
      import('../application/static/file-watch.js'),
      import('../application/static/file-viewer.js'),
      import('../application/static/file-manifest.js'),
      import('../application/static/file-chunks.js'),
      import('../application/static/file-details.js'),
      import('../application/static/file-links.js'),
      import('../application/static/canonical.js'),
      import('../application/static/ids.js'),
    ]);
  return { watch, viewer, manifest, chunks, details, links, canonical, ids };
};

const fileOf = async (lib, length, fileKey = null, poster = '') => {
  const plaintext = new Uint8Array(length).map((_, at) => at % 251);
  const chunkSize = lib.manifest.chunkSizeOf(length);
  const sealed = [];
  for (let index = 0; index * chunkSize < length; index++) {
    const from = index * chunkSize;
    const part = plaintext.subarray(from, from + chunkSize);
    sealed.push(
      await lib.chunks.sealChunk({ fileKey, index, plaintext: part }),
    );
  }
  const manifest = lib.manifest.createManifest({ length, chunks: sealed });
  const head = await lib.manifest.sealManifest({ fileKey, manifest });
  const value = { name: 'clip.webm', mime: 'video/webm', poster };
  const details = lib.details.createDetails(value);
  const told = await lib.details.sealDetails({ fileKey, details });
  const { utf8 } = lib.canonical;
  const blobs = new Map([
    [head.id, utf8(head.text)],
    [told.id, utf8(told.text)],
    ...sealed.map((chunk) => [chunk.id, chunk.bytes]),
  ]);
  const ids = sealed.map((chunk) => chunk.id);
  return { plaintext, blob: head.id, details: told.id, blobs, ids };
};

const nodeOf = (lib, file, tokens = []) => {
  const node = {
    reads: [],
    busy: false,
    gets: [],
    linked: async (token, id, options) => {
      if (!tokens.includes(token)) lib.canonical.fail('files/unknown');
      if (node.busy) {
        options.onWait();
        options.signal.throwIfAborted();
      }
      node.reads.push(id);
      return file.blobs.get(id) ?? null;
    },
    get: async (chat, id, options) => {
      node.gets.push([chat, options.operation]);
      node.reads.push(id);
      return file.blobs.get(id) ?? null;
    },
  };
  return node;
};

const watchOf = (lib, page, node, local, watch) => {
  const tab = { viewer: null };
  const client = {
    type: 'window',
    url: `${ORIGIN}${page}`,
    postMessage: (message, ports) => {
      if (message.type === lib.watch.RANGE) tab.viewer.serve(ports[0]);
    },
  };
  const clients = { get: async (id) => (id === 'tab' ? client : null) };
  tab.fetch = (path, init = {}) => {
    const url = new URL(path, ORIGIN);
    const request = new Request(url, init);
    const options = { clientId: 'tab', clients, nodeBlobs: node, local };
    return lib.watch.serveWatchFile(request, url, { ...options, watch });
  };
  tab.client = client;
  return tab;
};

const bytesOf = async (response) => {
  const buffer = await response.arrayBuffer();
  return new Uint8Array(buffer);
};

test('a link page plays a sealed file by ranges through its tab', async () => {
  const lib = await load();
  const fileKey = lib.manifest.newFileKey();
  const file = await fileOf(lib, 2_500_000, fileKey);
  const token = lib.ids.newToken();
  const key = lib.manifest.fileKeyText(fileKey);
  const node = nodeOf(lib, file, [token]);
  const link = { blob: file.blob, token, key, details: file.details };
  const page = lib.links.linkUrlOf(link);
  const tab = watchOf(lib, page, node);
  const parsed = lib.links.parseLink(new URL(page, ORIGIN).hash);
  tab.viewer = await lib.viewer.createViewer({
    page: parsed,
    fetch: tab.fetch,
  });
  assert.equal(tab.viewer.details.name, 'clip.webm');
  const path = lib.watch.watchFileUrl(file.blob);
  const headers = { Range: 'bytes=1500000-1600000' };
  const response = await tab.fetch(path, { headers });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('Content-Type'), 'video/webm');
  assert.equal(response.headers.get('Content-Security-Policy'), 'sandbox');
  assert.equal(
    response.headers.get('Content-Range'),
    'bytes 1500000-1600000/2500000',
  );
  const got = await bytesOf(response);
  assert.deepEqual(got, file.plaintext.subarray(1500000, 1600001));
  assert.deepEqual(node.reads, [file.blob, file.details, file.ids[1]]);
  const whole = await tab.fetch(path);
  assert.deepEqual(await bytesOf(whole), file.plaintext);
  assert.equal(new Set(node.reads).size, node.reads.length);
  tab.viewer.close();
});

test('a final range beyond 4 GiB and at the file limit', async (t) => {
  const lib = await load();
  const { chunkSizeOf, createManifest, sealManifest } = lib.manifest;
  for (const length of [2 ** 32 + 8191, lib.manifest.MAX_LENGTH]) {
    const size = chunkSizeOf(length);
    const index = Math.floor((length - 1) / size);
    const plaintext = kit.bytesOf(length - index * size);
    const fileKey = lib.manifest.newFileKey();
    const last = await lib.chunks.sealChunk({ fileKey, index, plaintext });
    const zero = '0'.repeat(64);
    const chunks = Array(index).fill({ id: zero, plain: zero });
    chunks.push(last);
    const manifest = createManifest({ length, chunks });
    const head = await sealManifest({ fileKey, manifest });
    const blobs = new Map([
      [head.id, lib.canonical.utf8(head.text)],
      [last.id, last.bytes],
    ]);
    const token = lib.ids.newToken();
    const key = lib.manifest.fileKeyText(fileKey);
    const page = { blob: head.id, token, key, details: '' };
    const node = nodeOf(lib, { blobs }, [token]);
    const tab = watchOf(lib, lib.links.linkUrlOf(page), node);
    tab.viewer = await lib.viewer.createViewer({ page, fetch: tab.fetch });
    t.after(tab.viewer.close);
    const path = lib.watch.watchFileUrl(head.id);
    const start = length - 4096;
    const headers = { Range: `bytes=${start}-` };
    const range = `bytes ${start}-${length - 1}/${length}`;
    const info = await tab.fetch(path, { method: 'HEAD', headers });
    assert.equal(info.status, 206);
    assert.equal(info.headers.get('Content-Range'), range);
    assert.equal(info.headers.get('Content-Length'), '4096');
    assert.equal(info.body, null);
    assert.deepEqual(node.reads, [head.id]);
    last.bytes[0] ^= 1;
    const corrupt = await tab.fetch(path, { headers });
    await assert.rejects(bytesOf(corrupt), /file\/chunk-hash/);
    last.bytes[0] ^= 1;
    const reply = await tab.fetch(path, { headers });
    assert.equal(reply.status, 206);
    assert.equal(reply.headers.get('Content-Range'), range);
    assert.equal(reply.headers.get('Content-Length'), '4096');
    assert.deepEqual(await bytesOf(reply), plaintext.subarray(-4096));
    assert.deepEqual(node.reads, [head.id, last.id, last.id]);
  }
});

test('an open chat page reads by its entry, the cache first', async () => {
  const lib = await load();
  const file = await fileOf(lib, 1_200_000);
  const node = nodeOf(lib, file);
  const entry = { chat: OPEN, operation: OPERATION, blob: file.blob };
  const page = lib.links.chatUrlOf({ ...entry, details: file.details });
  const cached = [];
  const local = async (asked, request, options) => {
    cached.push([asked.chat, asked.operation, options.contentType]);
    return cached.length > 1 ? new Response('kept') : null;
  };
  const tab = watchOf(lib, page, node, local);
  const parsed = lib.links.parseChatUrl(new URL(page, ORIGIN).search);
  tab.viewer = await lib.viewer.createViewer({
    page: parsed,
    fetch: tab.fetch,
  });
  const path = lib.watch.watchFileUrl(file.blob);
  const first = await tab.fetch(path);
  assert.deepEqual(await bytesOf(first), file.plaintext);
  assert.deepEqual(node.gets[0], [OPEN, OPERATION]);
  const second = await tab.fetch(path);
  assert.equal(await second.text(), 'kept');
  assert.equal(second.headers.get('Content-Type'), 'video/webm');
  assert.deepEqual(cached[0], [OPEN, OPERATION, 'video/webm']);
  tab.viewer.close();
});

test('a withdrawn link or another page gives nothing', async () => {
  const lib = await load();
  const fileKey = lib.manifest.newFileKey();
  const file = await fileOf(lib, 1000, fileKey);
  const token = lib.ids.newToken();
  const key = lib.manifest.fileKeyText(fileKey);
  const node = nodeOf(lib, file, []);
  const link = { blob: file.blob, token, key, details: '' };
  const page = lib.links.linkUrlOf(link);
  const tab = watchOf(lib, page, node);
  const parsed = lib.links.parseLink(new URL(page, ORIGIN).hash);
  await assert.rejects(
    lib.viewer.createViewer({ page: parsed, fetch: tab.fetch }),
    { code: 'files/unknown' },
  );
  const other = lib.watch.watchFileUrl('ab'.repeat(32), file.blob);
  const refused = await tab.fetch(other);
  assert.equal(refused.status, 404);
  tab.client.url = `${ORIGIN}/index.html${new URL(page, ORIGIN).hash}`;
  const elsewhere = await tab.fetch(lib.watch.watchFileUrl(file.blob));
  assert.equal(elsewhere.status, 404);
  assert.deepEqual(node.reads, []);
});

test('a busy node is told at once, so viewers can be asked', async () => {
  const lib = await load();
  const file = await fileOf(lib, 1000);
  const token = lib.ids.newToken();
  const node = nodeOf(lib, file, [token]);
  const page = lib.links.linkUrlOf({ blob: file.blob, token, key: '' });
  const tab = watchOf(lib, page, node);
  node.busy = true;
  const path = lib.watch.watchFileUrl(file.blob, file.blob);
  const response = await tab.fetch(path);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { code: 'blob/busy' });
  const parsed = lib.links.parseLink(new URL(page, ORIGIN).hash);
  await assert.rejects(
    lib.viewer.createViewer({ page: parsed, fetch: tab.fetch }),
    { code: 'blob/busy' },
  );
});

const guest = async (t, { files, nodeBlobs } = {}) => {
  const lib = await kit.load();
  const device = await kit.createDevice(lib, { files });
  t.after(device.close);
  const account = async () => null;
  const { storage } = device;
  const options = { storage, account, nodeBlobs };
  const service = lib.service.createFileService(options);
  return { ...service, close: device.close };
};

test('library rows read only the details by token or chat', async (t) => {
  const lib = await load();
  const fileKey = lib.manifest.newFileKey();
  const poster = Uint8Array.of(7, 8, 9);
  const file = await fileOf(lib, 100, fileKey, lib.canonical.b64u(poster));
  const { blob, details } = file;
  const token = lib.ids.newToken();
  const key = lib.manifest.fileKeyText(fileKey);
  const page = { blob, details, token, key };
  const node = nodeOf(lib, file, [token]);
  const { api } = await guest(t, { nodeBlobs: node });
  const text = await api.details({ blob, details, token });
  assert.deepEqual(lib.canonical.utf8(text), file.blobs.get(details));
  const empty = { ...page, details: '' };
  assert.equal(await lib.viewer.posterOf(empty, api), null);
  assert.deepEqual(await lib.viewer.posterOf(page, api), poster);
  assert.deepEqual(node.reads, [details, details]);

  const open = await fileOf(lib, 100, null, lib.canonical.b64u(poster));
  const chat = nodeOf(lib, open);
  const service = await guest(t, { nodeBlobs: chat });
  const entry = { chat: OPEN, operation: OPERATION };
  const route = { ...entry, blob: open.blob, details: open.details };
  const bytes = lib.canonical.utf8(await service.api.details(route));
  assert.deepEqual(bytes, open.blobs.get(open.details));
  assert.deepEqual(chat.gets, [[OPEN, OPERATION]]);
  assert.deepEqual(chat.reads, [open.details]);
});

test('a saved poster belongs to its file and account', async (t) => {
  const lib = await load();
  const files = await kit.load();
  const device = await kit.createDevice(files);
  t.after(device.close);
  let userId = kit.USER;
  const account = async () => ({ userId, deviceId: kit.DEVICE });
  const { storage } = device;
  const service = files.service.createFileService({ storage, account });
  const save = async (size, bytes) => {
    const file = await fileOf(lib, size, null, lib.canonical.b64u(bytes));
    const { blob, details } = file;
    const page = { chat: OPEN, operation: OPERATION, blob, details };
    const cache = await service.watch(page);
    await cache.keep(details, file.blobs.get(details));
    return page;
  };
  const poster = (page) => lib.viewer.posterOf(page, service.api);
  const first = Uint8Array.of(1, 2);
  const second = Uint8Array.of(3, 4);
  const one = await save(100, first);
  assert.deepEqual(await poster(one), first);
  userId = kit.PEER;
  const two = await save(200, second);
  assert.equal(await poster(one), null);
  assert.equal(await poster({ ...one, blob: two.blob }), null);
  assert.deepEqual(await poster(two), second);
  userId = kit.USER;
  assert.equal(await poster(two), null);
  assert.deepEqual(await poster(one), first);
});

test('library and player enforce the same details limit', async (t) => {
  const lib = await load();
  const token = lib.ids.newToken();
  const link = { blob: 'ab'.repeat(32), details: 'cd'.repeat(32), token };
  const limits = [];
  const nodeBlobs = {
    linked: async (token, id, { limit }) => {
      limits.push(limit);
      return new Uint8Array(2 * lib.details.MAX_DETAILS);
    },
  };
  const { api } = await guest(t, { nodeBlobs });
  await assert.rejects(api.details(link), { code: 'protected/size' });
  const href = lib.links.linkUrlOf({ ...link, key: '' });
  const tab = watchOf(lib, href, nodeBlobs);
  const path = lib.watch.watchFileUrl(link.blob, link.details);
  const response = await tab.fetch(path);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { code: 'protected/size' });
  assert.equal(limits.length, 2);
  assert.ok(limits[0] > lib.details.MAX_DETAILS);
  assert.equal(limits[0], limits[1]);
});

test('the worker refuses malformed details requests', async (t) => {
  const lib = await load();
  const file = await fileOf(lib, 100);
  const { blob, details } = file;
  const token = lib.ids.newToken();
  const node = nodeOf(lib, file, [token]);
  const { api } = await guest(t, { nodeBlobs: node });
  const link = { blob, details, token };
  const entry = { blob, details, chat: OPEN, operation: OPERATION };
  for (const args of [
    null,
    { blob, details },
    { ...link, key: '' },
    { ...link, ...entry },
    { ...link, token: 'short' },
    { ...link, blob: 'bad' },
    { ...link, details: '' },
    { ...entry, details: 'bad' },
    { ...entry, chat: 'bad' },
    { ...entry, operation: 'bad' },
  ]) {
    await assert.rejects(api.details(args), { code: 'files/invalid' });
  }
  assert.deepEqual(node.reads, []);
});

test('a guest resumes a sealed copy and plays offline', async (t) => {
  const lib = await load();
  const fileKey = lib.manifest.newFileKey();
  const poster = Uint8Array.of(1, 2, 3);
  const encoded = lib.canonical.b64u(poster);
  const file = await fileOf(lib, 1_200_000, fileKey, encoded);
  const { blob, details, blobs, ids, plaintext } = file;
  const token = lib.ids.newToken();
  const key = lib.manifest.fileKeyText(fileKey);
  const page = { blob, details, token, key };
  const href = lib.links.linkUrlOf(page);
  const node = nodeOf(lib, file, [token]);
  const files = kit.lastingFiles(await kit.load());
  let service = await guest(t, { files });
  const watch = (route) => {
    assert.equal(Object.hasOwn(route, 'key'), false);
    return service.watch(route);
  };
  const progress = [];
  const open = async () => {
    const tab = watchOf(lib, href, node, null, watch);
    const onProgress = () => progress.push(tab.viewer.copy.stored);
    const options = { page, fetch: tab.fetch, onProgress };
    tab.viewer = await lib.viewer.createViewer(options);
    return tab;
  };
  const first = await open();
  node.busy = true;
  const from = (viewer, indices) => {
    viewer.swarm.add('peer', { get: async (index) => blobs.get(ids[index]) });
    viewer.swarm.receive('peer', { indices });
  };
  from(first.viewer, [0]);
  await assert.rejects(first.viewer.keep());
  first.viewer.close();
  const cache = await service.watch(page);
  for (const id of [blob, details, ids[0]]) {
    assert.deepEqual(await cache.read(id), blobs.get(id));
  }
  assert.equal(await cache.read(ids[1]), null);
  assert.ok(progress.includes(1));
  await service.close();
  service = await guest(t, { files });
  const next = await open();
  assert.equal(next.viewer.copy.stored, 1);
  from(next.viewer, [1]);
  await next.viewer.keep();
  assert.equal(next.viewer.copy.complete, true);
  assert.equal(next.viewer.swarm.stats.peers, blobs.get(ids[1]).length);
  next.viewer.close();
  const text = await service.api.details({ blob, details, token });
  assert.deepEqual(lib.canonical.utf8(text), blobs.get(details));
  assert.deepEqual(await lib.viewer.posterOf(page, service.api), poster);
  const wrong = { ...page, key: lib.ids.newToken() };
  await assert.rejects(lib.viewer.posterOf(wrong, service.api), {
    code: 'file/details',
  });
  const offline = await open();
  const { viewer } = offline;
  assert.equal(viewer.copy.complete, true);
  from(viewer, [0, 1]);
  await viewer.swarm.get(0, { budget: 10000 });
  const path = lib.watch.watchFileUrl(blob);
  const response = await offline.fetch(path);
  assert.deepEqual(await bytesOf(response), plaintext);
  assert.equal(viewer.swarm.stats.node, 0);
  assert.equal(viewer.swarm.stats.peers, 0);
  assert.deepEqual(node.reads, [blob, details]);
  await viewer.remove();
  assert.equal(viewer.copy.complete, false);
  const removed = await service.watch(page);
  assert.deepEqual(await removed.saved(), []);
  assert.equal(await lib.viewer.posterOf(page, service.api), null);
  viewer.close();
  await assert.rejects(open(), { code: 'blob/busy' });
});

test('a full cache leaves a removable partial copy', async (t) => {
  const lib = await load();
  const file = await fileOf(lib, 100);
  const { blob, details } = file;
  const page = { chat: OPEN, operation: OPERATION, blob, details };
  const node = nodeOf(lib, file);
  const service = await guest(t);
  const cache = await service.watch(page);
  const watch = async () => ({
    ...cache,
    keep: async (id, bytes) => {
      if (id === file.ids[0]) throw new DOMException('', 'QuotaExceededError');
      await cache.keep(id, bytes);
    },
  });
  const href = lib.links.chatUrlOf(page);
  const tab = watchOf(lib, href, node, null, watch);
  tab.viewer = await lib.viewer.createViewer({ page, fetch: tab.fetch });
  await assert.rejects(tab.viewer.keep(), { code: 'file/quota' });
  assert.equal(tab.viewer.copy.complete, false);
  assert.equal(tab.viewer.copy.started, true);
  assert.deepEqual((await cache.saved()).sort(), [blob, details].sort());
  tab.client.url = `${ORIGIN}/index.html`;
  await assert.rejects(tab.viewer.remove());
  tab.client.url = ORIGIN + href;
  await tab.viewer.remove();
  assert.deepEqual(await cache.saved(), []);
  tab.viewer.close();
});

test('the worker refuses a forged manifest and wrong chunks', async (t) => {
  const lib = await load();
  const fileKey = lib.manifest.newFileKey();
  const file = await fileOf(lib, 128, fileKey);
  const { blob, blobs, ids } = file;
  const key = lib.manifest.fileKeyText(fileKey);
  const token = lib.ids.newToken();
  const page = { blob, token, key, details: '' };
  const service = await guest(t);
  const href = lib.links.linkUrlOf(page);
  const tab = watchOf(lib, href, null, null, service.watch);
  const cache = await service.watch(page);
  const text = new TextDecoder().decode(blobs.get(blob));
  const { manifest } = await lib.manifest.openManifest({ text, fileKey });
  const proof = await lib.manifest.manifestProof(fileKey, text);
  assert.equal(proof.seal.extractable, false);
  assert.deepEqual(proof.seal.usages, ['encrypt']);
  const path = lib.watch.watchFileUrl(blob);
  const attempt = async (given, bytes, head = { id: blob, text }) => {
    const proof = await lib.manifest.manifestProof(fileKey, head.text);
    const href = lib.links.linkUrlOf({ ...page, blob: head.id });
    tab.client.url = ORIGIN + href;
    tab.viewer = {
      serve(port) {
        port.onmessage = ({ data }) => {
          if (data.type === 'cancel') port.close();
          if (data.type === 'manifest') {
            port.postMessage({ manifest: given, proof });
          }
          if (data.type === 'chunk') port.postMessage({ bytes });
        };
      },
    };
    const target = lib.watch.watchFileUrl(head.id);
    const response = await tab.fetch(`${target}?copy`, { method: 'POST' });
    const result = await response.json();
    assert.equal(result.code, 'file/unavailable');
  };
  const bytes = blobs.get(ids[0]).slice();
  bytes[0] ^= 1;
  const other = await lib.manifest.blobIdOf(bytes);
  const chunks = [other + manifest.chunks[0].slice(64)];
  await attempt({ ...manifest, chunks }, bytes);
  assert.deepEqual(await cache.saved(), []);
  await attempt(manifest, bytes);
  assert.deepEqual(await cache.saved(), [blob]);
  const write = { method: 'POST', body: bytes };
  const refused = await tab.fetch(`${path}/${other}`, write);
  assert.equal(refused.status, 405);
  assert.equal(await cache.read(other), null);
  const shorter = { ...manifest, length: manifest.length - 1 };
  const head = await lib.manifest.sealManifest({ fileKey, manifest: shorter });
  await attempt(shorter, blobs.get(ids[0]), head);
  const partial = await service.watch({ ...page, blob: head.id });
  assert.deepEqual(await partial.saved(), [head.id]);
  tab.client.url = `${ORIGIN}/index.html`;
  const denied = await tab.fetch(`${path}?copy`, write);
  assert.equal(denied.status, 404);
});

test('the budget is the time buffered after the play position', async () => {
  const { viewer } = await load();
  const ranges = [
    [0, 4],
    [10, 25],
  ];
  const buffered = {
    length: ranges.length,
    start: (at) => ranges[at][0],
    end: (at) => ranges[at][1],
  };
  assert.equal(viewer.budgetOf({ buffered, currentTime: 12 }), 13000);
  assert.equal(viewer.budgetOf({ buffered, currentTime: 6 }), 0);
});
