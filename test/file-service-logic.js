'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const kit = require('./fixtures/files-kit.js');

const { OPEN, OTHER, DIRECT, GROUP, PERSONAL, MIB, LINKED, USER } = kit;
const { bytesOf, createDevice, createNode, createMesh, send, until } = kit;
const { holdBytes, post, routeOf, readAll, sha256 } = kit;

const HOUR = 60 * 60 * 1000;
const SCOPE = `local:files:${USER}`;

const world = async (t, options = {}) => {
  const lib = await kit.load();
  const node = options.node ?? createNode(lib);
  const device = await createDevice(lib, { node, ...options });
  t.after(() => device.close());
  return { lib, node, device };
};

const reader = async (t, lib, options) => {
  const device = await createDevice(lib, options);
  t.after(() => device.close());
  return device;
};

const stateOf = (device) => device.service.api.state();

const recordsOf = async (device, entity) => {
  const query = { entity, scope: SCOPE, limit: 32 };
  const { items } = await device.storage.query(query);
  return items;
};

const forward = async (lib, device, chat, item, from) => {
  const file = await device.service.copy(chat, { ...item, from });
  const posted = await post(lib, device, chat, [file]);
  return { file, ...posted };
};

test('the same open file in two chats has one address', async (t) => {
  const { lib, node, device } = await world(t);
  const bytes = bytesOf(300_000, 3);
  const sent = await send(lib, device, OPEN, bytes, { mime: 'image/png' });
  const { blob } = sent.item;
  assert.deepEqual(sent.staged, { blobs: [blob], parts: 2 });
  assert.deepEqual(sent.sealed.blobs, [blob]);
  assert.equal(sent.sealed.parts, 2);
  assert.equal(sent.item.key, '');
  assert.equal(sent.item.local, undefined);
  assert.deepEqual(
    node.stored.map(({ id }) => id),
    [sha256(bytes), blob],
  );
  const again = await device.service.seal(OPEN, sent.opId, [sent.file]);
  assert.deepEqual(again, sent.sealed);
  assert.deepEqual(await device.service.stage(OPEN, sent.opId), sent.staged);
  const copy = await send(lib, device, OTHER, bytes);
  assert.equal(copy.item.blob, blob);
  assert.equal(node.stored.length, 2);
  assert.equal(node.count(), 2);
  assert.deepEqual(
    node.duplicates.map(({ chat, id }) => [chat, id]),
    [
      [OTHER, sha256(bytes)],
      [OTHER, blob],
    ],
  );
  assert.equal((await recordsOf(device, 'file-cache')).length, 1);
  const evict = () => device.service.api.evict(sent.route);
  assert.deepEqual(await evict(), { evicted: false });
  await device.service.release(OPEN, sent.opId, [sent.file]);
  assert.deepEqual(await evict(), { evicted: false });
  await device.service.release(OTHER, copy.opId, [copy.file]);
  assert.deepEqual(await evict(), { evicted: true });
  assert.equal((await stateOf(device)).bytes, 0);
});

test('a sealed file gets a key of its own every time', async (t) => {
  const { lib, node, device } = await world(t);
  const bytes = bytesOf(5000, 4);
  const one = await send(lib, device, DIRECT, bytes);
  const two = await send(lib, device, DIRECT, bytes);
  assert.notEqual(one.item.key, two.item.key);
  assert.notEqual(one.item.blob, two.item.blob);
  const ids = node.stored.map(({ id }) => id);
  assert.equal(new Set(ids).size, 4);
  assert.ok(!ids.includes(sha256(bytes)));
  const text = new TextDecoder().decode(node.bytes(one.item.blob));
  assert.deepEqual(Object.keys(JSON.parse(text)).sort(), ['ct', 'iv', 'v']);
});

test('an entry goes to another node from here or the own node', async (t) => {
  const { lib, node, device } = await world(t);
  const bytes = bytesOf(2 * MIB + 5000, 6);
  const sent = await send(lib, device, DIRECT, bytes);
  const { opId, sealed, staged } = sent;
  const entry = { chat: DIRECT, op: 'signed', opId, files: sealed.files };
  const ids = node.stored.map(({ id }) => id);
  const asked = [];
  const placeOn = (other) => {
    const blobs = other.blobsFor();
    const putBytes = (chat, operation, id, part, options) => {
      asked.push(options.op);
      return blobs.putBytes(chat, operation, id, part);
    };
    return device.service.place(entry, { putBytes });
  };
  const contact = createNode(lib);
  assert.deepEqual(await placeOn(contact), staged);
  const progress = device.events.at(-1).data;
  assert.equal(progress.size, bytes.length);
  assert.equal(progress.done, progress.size);
  assert.deepEqual(
    contact.stored.map(({ id }) => id),
    ids,
  );
  assert.equal(node.reads.length, 0);
  await device.service.release(DIRECT, opId, [sent.file]);
  assert.deepEqual(await device.service.api.evict(sent.route), {
    evicted: true,
  });
  const later = createNode(lib);
  assert.deepEqual(await placeOn(later), staged);
  assert.deepEqual(
    later.stored.map(({ id }) => id),
    ids,
  );
  assert.ok(node.reads.length >= ids.length - 1);
  assert.ok(asked.every((op) => op === 'signed'));
  const done = createNode(lib);
  done.fault = async () => {
    throw kit.coded('blob/sent');
  };
  await assert.rejects(placeOn(done), { code: 'blob/sent' });
});

test('a sealed upload resumes after a crash with the same ids', async (t) => {
  const lib = await kit.load();
  const node = createNode(lib);
  const files = kit.lastingFiles(lib);
  const first = await createDevice(lib, { node, files });
  const bytes = bytesOf(2 * MIB + 5000, 4);
  const file = await holdBytes(first, DIRECT, bytes, { name: 'a.mp4' });
  const opId = lib.ids.randomId();
  await first.service.claim(DIRECT, opId, [file]);
  let puts = 0;
  node.fault = async (step) => {
    if (step === 'put' && ++puts === 3) throw new Error('crash');
  };
  const sealed = await first.service.seal(DIRECT, opId, [file]);
  assert.equal(node.stored.length, 0);
  await assert.rejects(first.service.stage(DIRECT, opId), /crash/);
  const partial = node.stored.map(({ id }) => id);
  assert.equal(partial.length, 2);
  await first.close();
  node.fault = null;
  const second = await createDevice(lib, { node, files });
  t.after(() => second.close());
  const staged = await second.service.stage(DIRECT, opId);
  assert.deepEqual(
    node.duplicates.map(({ id }) => id),
    partial,
  );
  const ids = node.stored.map(({ id }) => id);
  assert.equal(ids.length, 4);
  assert.deepEqual(ids.slice(0, 2), partial);
  const [item] = sealed.files;
  assert.equal(item.blob, ids[3]);
  assert.deepEqual(staged, { blobs: [item.blob], parts: 4 });
  assert.equal(item.name, 'a.mp4');
  const again = await second.service.seal(DIRECT, opId, [file]);
  assert.deepEqual(again, sealed);
  assert.deepEqual(await second.service.stage(DIRECT, opId), staged);
  assert.equal(node.stored.length, 4);
  node.name(DIRECT, opId, item);
  const other = await reader(t, lib, { node });
  const named = { name: 'x', mime: 'video/mp4' };
  const route = { ...routeOf(DIRECT, item, opId), ...named };
  const view = await other.service.describe(route);
  assert.deepEqual(view, { ...named, length: bytes.length });
  const read = await readAll(other, route, bytes.length);
  assert.deepEqual(new Uint8Array(read), bytes);
});

test('details are a blob of their own, sealed with the file', async (t) => {
  const { lib, node, device } = await world(t);
  const details = {
    name: 'talk.mp4',
    mime: 'video/mp4',
    duration: 60_000,
    chapters: [{ at: 0, title: 'Start' }],
  };
  const bytes = bytesOf(MIB + 10, 5);
  const sent = await send(lib, device, GROUP, bytes, { details });
  const { item } = sent;
  assert.match(item.details, /^[0-9a-f]{64}$/);
  assert.deepEqual(sent.staged.blobs, [item.blob, item.details].sort());
  assert.equal(sent.staged.parts, 4);
  assert.equal(sent.sealed.parts, 4);
  const text = new TextDecoder().decode(node.bytes(item.details));
  assert.ok(!text.includes('talk'));
  const fileKey = lib.manifests.readFileKey(item.key);
  const id = item.details;
  const opened = await lib.details.openDetails({ fileKey, text, id });
  assert.equal(opened.name, 'talk.mp4');
  assert.deepEqual(opened.chapters, details.chapters);
  const open = await send(lib, device, OPEN, bytes, { details });
  const clear = new TextDecoder().decode(node.bytes(open.item.details));
  assert.equal(JSON.parse(clear).name, 'talk.mp4');
});

test('a held file survives a restart and goes after a day', async (t) => {
  const lib = await kit.load();
  const node = createNode(lib);
  const files = kit.lastingFiles(lib);
  const clock = { time: Date.now() };
  const first = await createDevice(lib, { node, files, clock });
  const kept = await holdBytes(first, OPEN, bytesOf(1000, 5));
  const left = await holdBytes(first, OPEN, bytesOf(1000, 6));
  await first.close();
  const second = await createDevice(lib, { node, files, clock });
  t.after(() => second.close());
  const opId = lib.ids.randomId();
  await second.service.claim(OPEN, opId, [kept]);
  const other = lib.ids.randomId();
  await assert.rejects(second.service.claim(OPEN, other, [kept]), {
    code: 'files/claimed',
  });
  clock.time += 25 * HOUR;
  await second.service.release(OPEN, lib.ids.randomId(), []);
  const isOneLeft = async () =>
    (await recordsOf(second, 'file-hold')).length === 1;
  await until(isOneLeft);
  await assert.rejects(second.service.claim(OPEN, other, [left]), {
    code: 'files/unknown',
  });
  await second.service.claim(OPEN, opId, [kept]);
});

test('the cache evicts the least used files, never a pinned one', async (t) => {
  const { lib, node, device } = await world(t);
  const pinned = await send(lib, device, OPEN, bytesOf(100_000, 7));
  const routes = [];
  for (const seed of [8, 9, 10]) {
    routes.push(await node.putFile(OPEN, bytesOf(100_000, seed)));
  }
  for (const route of routes) {
    device.clock.time += 2 * 60_000;
    assert.deepEqual(await device.service.fetch(route), {
      state: 'complete',
    });
  }
  device.clock.time += 2 * 60_000;
  await device.service.fetch(routes[0]);
  const all = (await stateOf(device)).bytes;
  assert.ok(all > 400_000 && all < 404_000, `${all}`);
  await device.service.api.configure({ limits: { total: 250_000 } });
  await until(async () => (await stateOf(device)).bytes <= 250_000);
  const left = (await stateOf(device)).bytes;
  assert.ok(left > 200_000 && left < 202_000, `${left}`);
  const isCached = async (route) => {
    const request = new Request('http://local/file');
    const response = await device.service.serveLocal(route, request);
    await response?.body?.cancel();
    return response !== null;
  };
  assert.equal(await isCached(pinned.route), true);
  assert.equal(await isCached(routes[0]), true);
  node.online = false;
  assert.equal(await isCached(routes[1]), false);
  assert.equal(await isCached(routes[2]), false);
});

test('watch pins survive eviction and end with the last copy', async (t) => {
  const { node, device } = await world(t);
  const { service } = device;
  const route = await node.putFile(OPEN, bytesOf(1000));
  await service.fetch(route);
  const bytes = node.bytes(route.blob);
  const one = await service.watch({ ...route, details: '' });
  const two = await service.watch({ ...route, details: 'ab'.repeat(32) });
  await one.keep(route.blob, bytes);
  assert.equal(await two.read(route.blob), null);
  await two.keep(route.blob, bytes);
  await service.api.configure({ limits: { total: 1 } });
  await until(async () => (await stateOf(device)).bytes === bytes.length);
  await one.remove();
  assert.deepEqual(await one.saved(), []);
  assert.deepEqual(await two.read(route.blob), bytes);
  await two.remove();
  assert.equal((await stateOf(device)).bytes, 0);
  assert.deepEqual(await recordsOf(device, 'file-cache'), []);
});

test('an entry the device does not know gives no key', async (t) => {
  const { lib, node, device } = await world(t);
  const sent = await send(lib, device, GROUP, bytesOf(5000, 11));
  const other = await reader(t, lib, { node, keyOf: async () => null });
  const result = await other.service.fetch(sent.route);
  assert.deepEqual(result, { state: 'unavailable', code: 'file/no-key' });
  const { chat, operation, blob } = sent.route;
  assert.deepEqual(other.asked, [{ chat, operation, blob }]);
  assert.deepEqual(other.reports, []);
  assert.deepEqual(node.reads, []);
  const late = await reader(t, lib, { node });
  const done = await late.service.fetch(sent.route);
  assert.deepEqual(done, { state: 'complete' });
});

test('a changed chunk is refused and a good one taken later', async (t) => {
  const { lib, node, device } = await world(t);
  const bytes = bytesOf(MIB + 10, 12);
  const sent = await send(lib, device, DIRECT, bytes);
  const [chunk] = node.stored;
  node.tamper = (id, data) => {
    if (id === chunk.id) data[0] ^= 1;
    return data;
  };
  const other = await reader(t, lib, { node });
  await assert.rejects(readAll(other, sent.route, bytes.length));
  assert.equal((await other.service.fetch(sent.route)).state, 'failed');
  node.tamper = null;
  assert.deepEqual(await other.service.fetch(sent.route), {
    state: 'complete',
  });
});

test('an entry opens only a file of its own kind', async (t) => {
  const { lib, node, device } = await world(t);
  const sealed = await send(lib, device, DIRECT, bytesOf(1000, 41));
  const plain = await node.putFile(OPEN, bytesOf(1000, 42));
  const other = await reader(t, lib, { node });
  const claimOpen = lib.ids.randomId();
  node.put(DIRECT, claimOpen, node.bytes(sealed.item.blob));
  node.name(DIRECT, claimOpen, { blob: sealed.item.blob, key: '' });
  const claimSealed = lib.ids.randomId();
  node.put(GROUP, claimSealed, node.bytes(plain.blob));
  node.name(GROUP, claimSealed, { blob: plain.blob, key: sealed.item.key });
  const cases = [
    [{ ...sealed.route, operation: claimOpen }, 'file/no-key'],
    [{ ...plain, chat: GROUP, operation: claimSealed }, 'file/blob-fields'],
  ];
  for (const [route, code] of cases) {
    const fetched = await other.service.fetch(route);
    assert.equal(fetched.code, code);
    await assert.rejects(readAll(other, route, route.size), { code });
  }
});

test('a forward between closed chats sends no bytes', async (t) => {
  const { lib, node, device } = await world(t);
  const bytes = bytesOf(2 * MIB + 3, 13);
  const sent = await send(lib, device, DIRECT, bytes, { mime: 'video/mp4' });
  const stored = node.stored.length;
  const other = await reader(t, lib, { node });
  const from = { chat: DIRECT, operation: sent.opId };
  const moved = await forward(lib, other, GROUP, sent.item, from);
  assert.equal(moved.item.blob, sent.item.blob);
  assert.equal(moved.item.key, sent.item.key);
  assert.equal(moved.item.mime, 'video/mp4');
  assert.deepEqual(moved.staged, { blobs: [sent.item.blob], parts: 4 });
  assert.equal(moved.sealed.parts, 4);
  assert.equal(node.stored.length, stored);
  const writes = node.writes.filter((write) => write.chat === GROUP);
  assert.deepEqual(writes, []);
  const [copied] = node.copies;
  assert.deepEqual(copied.from, from);
  assert.equal(copied.ids.length, 4);
  assert.equal(node.reads.length, 1);
  const third = await reader(t, lib, { node });
  const read = await readAll(third, moved.route, bytes.length);
  assert.deepEqual(new Uint8Array(read), bytes);
  const gone = { chat: GROUP, operation: lib.ids.randomId() };
  await assert.rejects(forward(lib, other, GROUP, sent.item, gone), {
    code: 'file/no-key',
  });
});

test('sealed to open and back is a new upload', async (t) => {
  const { lib, node, device } = await world(t);
  const bytes = bytesOf(90_000, 23);
  const sent = await send(lib, device, GROUP, bytes, { mime: 'image/png' });
  await device.service.release(GROUP, sent.opId, [sent.file]);
  const other = await reader(t, lib, { node });
  const from = { chat: GROUP, operation: sent.opId };
  const opened = await forward(lib, other, OPEN, sent.item, from);
  assert.notEqual(opened.item.blob, sent.item.blob);
  assert.equal(opened.item.key, '');
  assert.ok(node.has(OPEN, opened.opId, sha256(bytes)));
  assert.deepEqual(node.copies, []);
  const back = { chat: OPEN, operation: opened.opId };
  const closed = await forward(lib, other, DIRECT, opened.item, back);
  assert.notEqual(closed.item.blob, sent.item.blob);
  assert.notEqual(closed.item.key, sent.item.key);
  const read = await readAll(device, closed.route, bytes.length);
  assert.deepEqual(new Uint8Array(read), bytes);
  const missing = { ...sent.item, blob: 'f'.repeat(64), from };
  await assert.rejects(other.service.copy(OPEN, missing), {
    code: 'file/no-key',
  });
});

test('the blob a copy gets is known before the copy', async (t) => {
  const { lib, node, device } = await world(t);
  const bytes = bytesOf(90_000, 29);
  const sent = await send(lib, device, GROUP, bytes, { mime: 'image/jpeg' });
  const other = await reader(t, lib, { node });
  const from = { chat: GROUP, operation: sent.opId };
  const source = { ...sent.item, from };
  assert.equal(await other.service.blobOf(DIRECT, source), sent.item.blob);
  const open = await other.service.blobOf(OPEN, source);
  const reads = node.reads.length;
  assert.equal(await other.service.blobOf(OTHER, source), open);
  assert.equal(node.reads.length, reads);
  const opened = await forward(lib, other, OPEN, sent.item, from);
  assert.equal(opened.item.blob, open);
  const back = { ...opened.item, from: { chat: OPEN, operation: opened.opId } };
  assert.equal(await other.service.blobOf(OTHER, back), open);
  assert.equal(await other.service.blobOf(DIRECT, back), '');
});

test('sealing and uploading report their bytes', async (t) => {
  const { lib, device } = await world(t);
  const length = 2 * MIB + 9;
  const sent = await send(lib, device, DIRECT, bytesOf(length, 25));
  const sending = device.events
    .filter(({ name }) => name === 'protectedfiles/sending')
    .map(({ data }) => data);
  const last = (state) => sending.findLast((item) => item.state === state);
  const done = { chat: DIRECT, opId: sent.opId, size: length, done: length };
  assert.deepEqual(last('sealing'), { ...done, state: 'sealing' });
  assert.deepEqual(last('uploading'), { ...done, state: 'uploading' });
  const state = await device.service.api.state();
  assert.deepEqual(state.sending, []);
});

test('resuming a large upload counts confirmed parts once', async (t) => {
  const { lib, node, device } = await world(t);
  const size = 65 * MIB + 1;
  const file = await holdBytes(device, DIRECT, bytesOf(size, 19));
  const opId = lib.ids.randomId();
  await device.service.seal(DIRECT, opId, [file]);
  const stage = () => device.service.stage(DIRECT, opId);
  let puts = 0;
  node.fault = async (step) => {
    if (step !== 'put') return;
    device.clock.time += 1000;
    if (++puts === 66) throw kit.coded('sync/offline');
  };
  await assert.rejects(stage(), { code: 'sync/offline' });
  assert.equal(device.events.at(-1).data.done, 65 * MIB);
  await stage();
  const sent = device.events
    .filter(({ data }) => data.state === 'uploading')
    .map(({ data }) => data.done);
  assert.equal(sent.at(-1), size);
  assert.ok(sent.every((done, i) => i === 0 || done >= sent[i - 1]));
  assert.equal(node.duplicates.length, 65);
});

test('a cancelled item stops its upload and says so', async (t) => {
  const { lib, node, device } = await world(t);
  const file = await holdBytes(device, DIRECT, bytesOf(3 * MIB, 29));
  const opId = lib.ids.randomId();
  await device.service.seal(DIRECT, opId, [file]);
  const gate = Promise.withResolvers();
  const entered = Promise.withResolvers();
  node.fault = async (step) => {
    if (step !== 'put') return;
    entered.resolve();
    await gate.promise;
  };
  const staging = device.service.stage(DIRECT, opId);
  await entered.promise;
  await device.service.release(DIRECT, opId, [file]);
  gate.resolve();
  await assert.rejects(staging, { name: 'AbortError' });
  assert.ok(node.stored.length < 2);
  const events = device.events.filter(
    ({ name }) => name === 'protectedfiles/sending',
  );
  assert.equal(events.at(-1).data.state, 'stopped');
  assert.deepEqual((await device.service.api.state()).sending, []);
});

test('a read from the node names the entry of the file', async (t) => {
  const { lib, node, device } = await world(t);
  const sent = await send(lib, device, DIRECT, bytesOf(MIB + 5, 21));
  const other = await reader(t, lib, { node });
  assert.deepEqual(await other.service.fetch(sent.route), {
    state: 'complete',
  });
  const asked = node.reads.filter(({ chat }) => chat === DIRECT);
  assert.equal(asked.length, 3);
  assert.ok(asked.every(({ operation }) => operation === sent.opId));
  const wrong = { ...sent.route, operation: 'x' };
  await assert.rejects(other.service.fetch(wrong), {
    code: 'files/operation',
  });
});

test('a file sealed without the node goes to linked devices', async (t) => {
  const { lib, node, device } = await world(t);
  const mesh = createMesh();
  mesh.link(LINKED, device.service.blobs);
  node.online = false;
  const length = MIB + 70_000;
  const file = await holdBytes(device, DIRECT, bytesOf(length, 19));
  const opId = lib.ids.randomId();
  await device.service.claim(DIRECT, opId, [file]);
  const unsealed = device.service.stage(DIRECT, opId);
  await assert.rejects(unsealed, { code: 'files/unsealed' });
  const sealed = await device.service.seal(DIRECT, opId, [file]);
  assert.equal(sealed.parts, 3);
  const [item] = sealed.files;
  const entry = { chat: DIRECT, operation: opId, blob: item.blob };
  assert.equal(await device.service.blobs.isPending(entry), true);
  const keyOf = async () => lib.manifests.readFileKey(item.key);
  const other = await reader(t, lib, { node, mesh, keyOf });
  const route = routeOf(DIRECT, item, opId);
  const read = await readAll(other, route, length);
  assert.deepEqual(new Uint8Array(read), bytesOf(length, 19));
  await assert.rejects(device.service.stage(DIRECT, opId), {
    code: 'sync/offline',
  });
  assert.equal(node.stored.length, 0);
  node.online = true;
  const staged = await device.service.stage(DIRECT, opId);
  assert.deepEqual(staged, { blobs: sealed.blobs, parts: 3 });
  assert.equal(node.stored.at(-1).id, item.blob);
  assert.equal(node.stored.length, 3);
});

test('linked devices serve files when the node is away', async (t) => {
  const { lib, node, device } = await world(t);
  const mesh = createMesh();
  const open = await send(lib, device, OPEN, bytesOf(70_000, 13));
  const sealed = await send(lib, device, DIRECT, bytesOf(MIB + 7, 14));
  mesh.link(LINKED, device.service.blobs);
  node.online = false;
  const other = await reader(t, lib, { node, mesh });
  const length = MIB + 7;
  const read = await readAll(other, sealed.route, length);
  assert.deepEqual(new Uint8Array(read), bytesOf(length, 14));
  const result = await other.service.fetch(open.route);
  assert.deepEqual(result, { state: 'complete' });
  assert.ok(mesh.asked.every(({ device: id }) => id === LINKED));
  assert.ok(mesh.asked.some(({ chat }) => chat === OPEN));
  assert.ok(mesh.asked.every(({ operation }) => operation !== undefined));
});

test('a closed group newcomer gets nothing from before joining', async (t) => {
  const { lib, node, device } = await world(t);
  const { createFileRights } =
    await import('../application/static/file-rights.js');
  const details = { name: 'old.mp4', mime: 'video/mp4' };
  const bytes = bytesOf(MIB + 9, 43);
  const early = await send(lib, device, GROUP, bytes, { details });
  const from = { chat: GROUP, operation: early.opId };
  const late = await forward(lib, device, GROUP, early.item, from);
  assert.equal(late.item.blob, early.item.blob);
  await device.service.release(GROUP, early.opId, [early.file]);
  await device.service.release(GROUP, late.opId, [late.file]);
  const seqs = new Map([
    [early.opId, 4],
    [late.opId, 12],
  ]);
  const newcomer = 'b1'.repeat(32);
  const peer = 'd4'.repeat(32);
  const rights = createFileRights({
    local: () => ({ userId: USER, deviceId: 'd0'.repeat(32) }),
    lists: () => ({
      member: async (chat, userId) =>
        userId === newcomer ? { role: 'member', since: 10 } : null,
      seqOf: async (chat, operation) => seqs.get(operation) ?? null,
    }),
    peerOf: async (userId) => ({ userId, kind: 'full' }),
    isBlocked: async () => false,
    isPending: device.service.blobs.isPending,
  });
  const ask = (route) =>
    rights({ device: peer, userId: newcomer, scope: route.chat, ...route });
  const { blobs } = device.service;
  const serves = async (operation, id) => {
    const entry = { chat: GROUP, operation, blob: early.item.blob };
    const isAllowed = await ask(entry);
    return isAllowed ? blobs.has(entry, id) : false;
  };
  const chunk = node.stored.find(({ size }) => size > MIB / 2).id;
  for (const id of [early.item.blob, chunk, early.item.details]) {
    assert.equal(await serves(early.opId, id), false);
  }
  assert.equal(await serves(late.opId, early.item.blob), true);
  assert.equal(await serves(late.opId, chunk), true);
  const mesh = createMesh();
  mesh.allow = (id, route) => ask(route);
  mesh.link(LINKED, blobs);
  node.online = false;
  const other = await reader(t, lib, { node, mesh, userId: newcomer });
  await assert.rejects(readAll(other, early.route, bytes.length), {
    code: 'file/unavailable',
  });
  const read = await readAll(other, late.route, bytes.length);
  assert.deepEqual(new Uint8Array(read), bytes);
});

test('no right to the entry gives nothing for a known hash', async (t) => {
  const { lib, node, device } = await world(t);
  const sent = await send(lib, device, GROUP, bytesOf(4000, 44));
  const own = await send(lib, device, OPEN, bytesOf(4000, 45));
  const { blobs } = device.service;
  const chunk = node.stored[0].id;
  const named = { chat: OPEN, operation: own.opId, blob: sent.item.blob };
  assert.equal(await blobs.has(named, sent.item.blob), false);
  assert.equal(await blobs.has(named, chunk), false);
  assert.equal(await blobs.read(named, chunk), null);
  const entry = { chat: GROUP, operation: sent.opId, blob: sent.item.blob };
  assert.equal(await blobs.has(entry, own.item.blob), false);
  assert.equal(await blobs.has(entry, chunk), true);
  const stranger = await reader(t, lib, {
    node,
    userId: 'c3'.repeat(32),
    keyOf: async () => null,
  });
  const result = await stranger.service.fetch(sent.route);
  assert.deepEqual(result, { state: 'unavailable', code: 'file/no-key' });
});

test('forget removes the uses of a chat and its handles', async (t) => {
  const { lib, node, device } = await world(t);
  const sent = await send(lib, device, GROUP, bytesOf(40_000, 15));
  await send(lib, device, OPEN, bytesOf(30_000, 16));
  const waiting = await holdBytes(device, GROUP, bytesOf(20_000, 17));
  await device.service.forget(GROUP);
  const opId = lib.ids.randomId();
  await assert.rejects(device.service.claim(GROUP, opId, [waiting]), {
    code: 'files/unknown',
  });
  const request = new Request('http://local/file');
  node.online = false;
  assert.equal(await device.service.serveLocal(sent.route, request), null);
  const left = (await stateOf(device)).bytes;
  assert.ok(left > 30_000 && left < 31_000, `${left}`);
  assert.equal((await recordsOf(device, 'file-use')).length, 1);
});

test('a file stays while another chat uses it', async (t) => {
  const { node, device } = await world(t);
  const bytes = bytesOf(50_000, 18);
  const one = await node.putFile(OPEN, bytes);
  const two = await node.putFile(OTHER, bytes);
  assert.equal(one.blob, two.blob);
  for (const route of [one, two]) {
    assert.deepEqual(await device.service.fetch(route), {
      state: 'complete',
    });
  }
  assert.equal((await recordsOf(device, 'file-cache')).length, 1);
  assert.equal((await recordsOf(device, 'file-use')).length, 2);
  await device.service.forget(OPEN);
  node.online = false;
  const read = await readAll(device, two, bytes.length);
  assert.deepEqual(new Uint8Array(read), bytes);
  await device.service.unuse(OTHER, two.blob);
  assert.deepEqual(await recordsOf(device, 'file-cache'), []);
  assert.equal((await stateOf(device)).bytes, 0);
});

test('a file forgotten by one chat while another gets it stays', async (t) => {
  const lib = await kit.load();
  const node = createNode(lib);
  const gate = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const keyOf = async (chat, operation, blob) => {
    if (chat === OTHER) {
      entered.resolve();
      await gate.promise;
    }
    return node.keyOf(chat, operation, blob);
  };
  const { device } = await world(t, { node, keyOf });
  const bytes = bytesOf(40_000, 99);
  const open = await node.putFile(OPEN, bytes);
  const other = await node.putFile(OTHER, bytes);
  await device.service.fetch(open);
  const fetching = device.service.fetch(other);
  await entered.promise;
  await device.service.forget(OPEN);
  gate.resolve();
  assert.deepEqual(await fetching, { state: 'complete' });
  node.online = false;
  const read = await readAll(device, other, bytes.length);
  assert.deepEqual(new Uint8Array(read), bytes);
  const kept = (await stateOf(device)).bytes;
  assert.ok(kept > bytes.length && kept < bytes.length + 1000);
});

test('twenty pictures opened at once all arrive', async (t) => {
  const { node, device } = await world(t);
  const routes = [];
  for (let seed = 30; seed < 50; seed++) {
    routes.push(await node.putFile(OPEN, bytesOf(20_000 + seed, seed)));
  }
  const all = routes.map((route) => device.service.fetch(route));
  for (const result of await Promise.all(all)) {
    assert.deepEqual(result, { state: 'complete' });
  }
  const views = await Promise.all(
    routes.map((route) => device.service.describe(route)),
  );
  assert.deepEqual(
    views.map(({ length }) => length),
    routes.map((route, at) => 20_030 + at),
  );
});

test('a body gone from the disk is fetched again', async (t) => {
  const { node, device } = await world(t);
  const bytes = bytesOf(60_000, 19);
  const route = await node.putFile(OPEN, bytes);
  await device.service.fetch(route);
  const [item] = await recordsOf(device, 'file-cache');
  await device.storage.binary.remove(item.data.body);
  const request = new Request('http://local/file');
  assert.equal(await device.service.serveLocal(route, request), null);
  const read = await readAll(device, route, bytes.length);
  assert.deepEqual(new Uint8Array(read), bytes);
  const chunk = sha256(bytes);
  assert.equal(node.reads.filter(({ id }) => id === chunk).length, 2);
});

test('what the person opens goes before what was only wanted', async (t) => {
  const { node, device } = await world(t);
  await device.service.api.configure({
    mode: 'full',
    transfers: { window: 1 },
  });
  const routes = [];
  for (const seed of [60, 61, 62, 63]) {
    routes.push(await node.putFile(OPEN, bytesOf(1000, seed)));
  }
  const blobs = routes.map(({ blob }) => blob);
  const gate = Promise.withResolvers();
  const order = [];
  node.fault = async (step, chat, id) => {
    if (!blobs.includes(id)) return;
    order.push(id);
    if (order.length === 1) await gate.promise;
  };
  const first = device.service.fetch(routes[0]);
  await until(() => order.length === 1);
  await device.service.want(OPEN, routes.slice(1, 3));
  await until(async () => (await stateOf(device)).active.length === 3);
  const opened = device.service.fetch(routes[3]);
  const promoted = device.service.fetch(routes[2]);
  gate.resolve();
  await Promise.all([first, opened, promoted]);
  await until(() => order.length === 4);
  assert.deepEqual(order, [blobs[0], blobs[3], blobs[2], blobs[1]]);
});

test('a cancelled or forgotten request leaves the queue', async (t) => {
  const { node, device } = await world(t);
  await device.service.api.configure({ transfers: { window: 1 } });
  const routes = [
    await node.putFile(OPEN, bytesOf(1000, 70)),
    await node.putFile(OPEN, bytesOf(1000, 71)),
    await node.putFile(OTHER, bytesOf(1000, 72)),
  ];
  const [one, two] = routes.map(({ blob }) => blob);
  const gate = Promise.withResolvers();
  const order = [];
  node.fault = async (step, chat, id) => {
    if (!routes.some(({ blob }) => blob === id)) return;
    order.push(id);
    if (order.length === 1) await gate.promise;
  };
  const first = device.service.fetch(routes[0]);
  await until(() => order.length === 1);
  const second = device.service.fetch(routes[1]);
  const third = device.service.fetch(routes[2]);
  await until(async () => (await stateOf(device)).active.length === 3);
  assert.deepEqual(device.service.api.cancel({ chat: OPEN, blob: two }), {
    cancelled: true,
  });
  assert.equal((await second).state, 'cancelled');
  const forgotten = device.service.forget(OTHER);
  assert.equal((await third).state, 'cancelled');
  await forgotten;
  gate.resolve();
  assert.deepEqual(await first, { state: 'complete' });
  assert.deepEqual(order, [one]);
});

test('a wider window lets waiting requests start', async (t) => {
  const { node, device } = await world(t);
  await device.service.api.configure({ transfers: { window: 1 } });
  const routes = [];
  for (const seed of [80, 81, 82]) {
    routes.push(await node.putFile(OPEN, bytesOf(900, seed)));
  }
  const gate = Promise.withResolvers();
  let started = 0;
  node.fault = async (step, chat, id) => {
    if (!routes.some(({ blob }) => blob === id)) return;
    started++;
    await gate.promise;
  };
  const all = routes.map((route) => device.service.fetch(route));
  await until(() => started === 1);
  await device.service.api.configure({ transfers: { window: 3 } });
  await until(() => started === 3);
  gate.resolve();
  for (const result of await Promise.all(all)) {
    assert.deepEqual(result, { state: 'complete' });
  }
});

test('a full disk is reported as such', async (t) => {
  const { lib, node, device } = await world(t);
  const mesh = createMesh();
  const route = await node.putFile(OPEN, bytesOf(1000, 90));
  const quota = Object.assign(new Error('full'), {
    name: 'QuotaExceededError',
  });
  node.fault = async () => {
    throw quota;
  };
  const other = await reader(t, lib, { node, mesh });
  mesh.link(LINKED, device.service.blobs);
  const result = await other.service.fetch(route);
  assert.deepEqual(result, { state: 'quota', code: 'file/quota' });
});

test('a download stopped by forget leaves nothing behind', async (t) => {
  const { lib, node, device } = await world(t);
  const bytes = bytesOf(MIB + 100, 91);
  const sent = await send(lib, device, DIRECT, bytes);
  await device.service.release(DIRECT, sent.opId, [sent.file]);
  const other = await reader(t, lib, { node });
  const second = node.stored[1].id;
  const gate = Promise.withResolvers();
  let waiting = false;
  node.fault = async (step, chat, id) => {
    if (id !== second) return;
    waiting = true;
    await gate.promise;
  };
  const fetching = other.service.fetch(sent.route);
  await until(() => waiting);
  const forgetting = other.service.forget(DIRECT);
  gate.resolve();
  await forgetting;
  assert.equal((await fetching).state, 'cancelled');
  assert.deepEqual(await recordsOf(other, 'file-cache'), []);
  assert.equal((await stateOf(other)).bytes, 0);
});

test('personal files use the same path with a key of their own', async (t) => {
  const { lib, node, device } = await world(t);
  const bytes = bytesOf(3000, 92);
  const sent = await send(lib, device, PERSONAL, bytes, { name: 'r.webm' });
  assert.notEqual(sent.item.key, '');
  const other = await reader(t, lib, { node });
  const read = await readAll(other, sent.route, bytes.length);
  assert.deepEqual(new Uint8Array(read), bytes);
  const foreign = `personal:${kit.PEER}`;
  await assert.rejects(holdBytes(device, foreign, bytes), {
    code: 'files/scope',
  });
});

test('a manifest gone from the disk is fetched again', async (t) => {
  const { lib, node, device } = await world(t);
  const bytes = bytesOf(4000, 93);
  const sent = await send(lib, device, DIRECT, bytes, { name: 'm.txt' });
  const files = kit.lastingFiles(lib);
  const first = await createDevice(lib, { node, files });
  assert.deepEqual(await first.service.fetch(sent.route), {
    state: 'complete',
  });
  const [item] = await recordsOf(first, 'file-cache');
  await first.storage.binary.remove(item.data.manifest);
  await first.close();
  const second = await reader(t, lib, { node, files });
  const reads = node.reads.length;
  assert.equal((await second.service.describe(sent.route)).length, 4000);
  assert.equal(node.reads.length, reads + 1);
});

test('forget stops an upload of its chat', async (t) => {
  const { lib, node, device } = await world(t);
  const file = await holdBytes(device, GROUP, bytesOf(2 * MIB, 94));
  const opId = lib.ids.randomId();
  await device.service.claim(GROUP, opId, [file]);
  const gate = Promise.withResolvers();
  let waiting = false;
  node.fault = async (step) => {
    if (step !== 'put') return;
    waiting = true;
    await gate.promise;
  };
  await device.service.seal(GROUP, opId, [file]);
  const staging = device.service.stage(GROUP, opId);
  await until(() => waiting);
  const forgetting = device.service.forget(GROUP);
  gate.resolve();
  await assert.rejects(staging, { name: 'AbortError' });
  await forgetting;
  assert.equal(node.stored.length, 1);
});

test('the hourly sweep removes drafts older than a day', async (t) => {
  const { device } = await world(t);
  const calls = [];
  const { storage } = device;
  const collect = storage.collectBinary.bind(storage);
  storage.collectBinary = (namespace, options) => {
    calls.push({ namespace, options });
    return collect(namespace, options);
  };
  await holdBytes(device, OPEN, bytesOf(500, 95));
  await until(() => calls.length === 1);
  const [{ namespace, options }] = calls;
  assert.ok(namespace.startsWith('protected-'));
  assert.deepEqual(options, {
    references: [],
    draftsBefore: device.clock.time - 24 * HOUR,
  });
  await holdBytes(device, OPEN, bytesOf(500, 96));
  assert.equal(calls.length, 1);
  assert.deepEqual(device.reports, []);
});

test('a busy node shows the request as waiting', async (t) => {
  const { node, device } = await world(t);
  const route = await node.putFile(OPEN, bytesOf(2000, 97));
  const { blob } = route;
  const gate = Promise.withResolvers();
  node.fault = async (step, chat, id, onWait) => {
    onWait?.();
    await gate.promise;
  };
  const fetching = device.service.fetch(route);
  const isWaiting = async () => {
    const { active } = await stateOf(device);
    return active.some((job) => job.blob === blob && job.state === 'waiting');
  };
  await until(isWaiting);
  gate.resolve();
  assert.deepEqual(await fetching, { state: 'complete' });
});

test('a body sealed after its record went is dropped', async (t) => {
  const { lib, node, device } = await world(t);
  const bytes = bytesOf(MIB + 100, 98);
  const sent = await send(lib, device, DIRECT, bytes);
  const other = await reader(t, lib, { node });
  const last = node.stored[1].id;
  const gate = Promise.withResolvers();
  let waiting = false;
  node.fault = async (step, chat, id) => {
    if (id !== last) return;
    waiting = true;
    await gate.promise;
  };
  const fetching = other.service.fetch(sent.route);
  await until(() => waiting);
  const [record] = await recordsOf(other, 'file-cache');
  const entity = 'file-cache';
  const { revision } = record;
  const options = { entity, scope: SCOPE, revision, sync: 'local' };
  assert.ok(await other.storage.delete(record.id, options));
  gate.resolve();
  await fetching;
  const { namespace } = record.data.manifest;
  const body = { hash: 'sha256', digest: sha256(bytes), size: bytes.length };
  assert.equal(await other.storage.binary.has({ ...body, namespace }), false);
  assert.deepEqual(await recordsOf(other, 'file-cache'), []);
});

const claimedOf = async (lib, node, length) => {
  const { manifests } = lib;
  const chunkSize = manifests.chunkSizeOf(length);
  const count = Math.ceil(length / chunkSize);
  const chunks = Array.from({ length: count }, (_, at) => ({
    id: sha256(bytesOf(32, at + 1)),
    plain: sha256(bytesOf(16, at + 1)),
  }));
  const manifest = manifests.createManifest({ length, chunks });
  const fileKey = manifests.newFileKey();
  const { text } = await manifests.sealManifest({ fileKey, manifest });
  const bytes = new TextEncoder().encode(text);
  const operation = lib.ids.randomId();
  const blob = node.put(GROUP, operation, bytes);
  const key = manifests.fileKeyText(fileKey);
  node.name(GROUP, operation, { blob, key });
  return { operation, blob, bytes: bytes.length };
};

test('the cache counts checked bytes of the declared size', async (t) => {
  const { lib, node, device } = await world(t);
  await device.service.api.configure({ limits: { total: 256 * MIB } });
  const sender = await reader(t, lib, { node });
  const sent = await send(lib, sender, GROUP, bytesOf(MIB, 21));
  assert.deepEqual(await device.service.fetch(sent.route), {
    state: 'complete',
  });
  const kept = (await stateOf(device)).bytes;
  assert.ok(kept > MIB && kept < MIB + 64 * 1024);
  const huge = await claimedOf(lib, node, 1024 * MIB);
  const other = { ...sent.route, ...huge, size: MIB };
  const refused = await device.service.fetch(other);
  assert.deepEqual(refused, { state: 'failed', code: 'file/size' });
  await assert.rejects(device.service.describe(other), { code: 'file/size' });
  const large = await device.service.fetch({ ...other, size: 1024 * MIB });
  assert.deepEqual(large, { state: 'unavailable', code: 'file/too-large' });
  const empty = await claimedOf(lib, node, 128 * MIB);
  const missing = { ...sent.route, ...empty, size: 128 * MIB };
  const away = await device.service.fetch(missing);
  assert.deepEqual(away, { state: 'unavailable', code: 'file/unavailable' });
  assert.equal((await stateOf(device)).bytes, kept + empty.bytes);
  node.online = false;
  const request = new Request('http://local/file');
  const response = await device.service.serveLocal(sent.route, request);
  const read = new Uint8Array(await response.arrayBuffer());
  assert.deepEqual(read, bytesOf(MIB, 21));
});

test('a clear file above the cache limit streams checked chunks', async (t) => {
  const { lib, node, device } = await world(t);
  const sender = await reader(t, lib, { node });
  const small = await send(lib, sender, OPEN, bytesOf(200_000, 51));
  assert.deepEqual(await device.service.fetch(small.route), {
    state: 'complete',
  });
  const kept = (await stateOf(device)).bytes;
  await device.service.api.configure({ limits: { total: 2 * MIB } });
  const bytes = bytesOf(3 * MIB + 5, 52);
  const sent = await send(lib, sender, OPEN, bytes);
  const result = await device.service.fetch(sent.route);
  assert.deepEqual(result, { state: 'unavailable', code: 'file/too-large' });
  const read = await readAll(device, sent.route, bytes.length);
  assert.deepEqual(new Uint8Array(read), bytes);
  assert.equal((await stateOf(device)).bytes, kept);
  const [chunk] = node.stored.filter(({ size }) => size === MIB);
  node.tamper = (id, data) => {
    if (id === chunk.id) data[0] ^= 1;
    return data;
  };
  const other = await reader(t, lib, { node });
  await assert.rejects(readAll(other, sent.route, bytes.length), {
    code: 'file/chunk-hash',
  });
});

test('a cached file is not given under a wrong key', async (t) => {
  const { lib, node, device } = await world(t);
  const bytes = bytesOf(MIB + 20, 53);
  const sent = await send(lib, device, GROUP, bytes);
  const { blob } = sent.item;
  const wrong = lib.manifests.fileKeyText(lib.manifests.newFileKey());
  const routes = [];
  for (const key of [wrong, '']) {
    const operation = lib.ids.randomId();
    node.name(DIRECT, operation, { blob, key });
    routes.push({ ...sent.route, chat: DIRECT, operation });
  }
  const request = new Request('http://local/file');
  const code = 'file/no-key';
  for (const route of routes) {
    const fetched = await device.service.fetch(route);
    assert.deepEqual(fetched, { state: 'unavailable', code });
    await assert.rejects(device.service.serveLocal(route, request), { code });
    await assert.rejects(readAll(device, route, bytes.length), { code });
    await assert.rejects(device.service.describe(route), { code });
    const from = { chat: route.chat, operation: route.operation };
    const file = { ...sent.item, from };
    await assert.rejects(device.service.copy(OPEN, file), { code });
    await assert.rejects(device.service.copy(DIRECT, file), { code });
  }
  const read = await readAll(device, sent.route, bytes.length);
  assert.deepEqual(new Uint8Array(read), bytes);
});

test('a broken download counts the body sent later', async (t) => {
  const { lib, node, device } = await world(t);
  const bytes = bytesOf(MIB + 10, 54);
  const route = await node.putFile(OPEN, bytes);
  const manifest = node.bytes(route.blob).length;
  node.fault = async (step, chat, id) => {
    if (step === 'get' && id !== route.blob) throw new Error('broken');
  };
  const broken = await device.service.fetch(route);
  assert.equal(broken.state, 'failed');
  node.fault = null;
  const reserved = (await stateOf(device)).bytes;
  assert.equal(reserved, manifest);
  const sent = await send(lib, device, OPEN, bytes);
  assert.equal(sent.item.blob, route.blob);
  assert.equal((await stateOf(device)).bytes, bytes.length + manifest);
  await device.service.release(OPEN, sent.opId, [sent.file]);
  const evicted = await device.service.api.evict(sent.route);
  assert.deepEqual(evicted, { evicted: true });
  assert.equal((await stateOf(device)).bytes, 0);
});

test('a played file takes the node only at the start', async (t) => {
  const { lib, node, device } = await world(t);
  const bytes = bytesOf(2 * MIB + 30, 55);
  const sent = await send(lib, device, DIRECT, bytes);
  const mesh = createMesh();
  mesh.link(LINKED, device.service.blobs);
  const other = await reader(t, lib, { node, mesh });
  const reads = node.reads.length;
  const read = await readAll(other, sent.route, bytes.length);
  assert.deepEqual(new Uint8Array(read), bytes);
  const chunks = node.stored.slice(0, 3).map(({ id }) => id);
  const fromNode = node.reads.slice(reads).map(({ id }) => id);
  assert.deepEqual(fromNode, [sent.item.blob, chunks[0]]);
  const fromPeers = mesh.asked.map(({ id }) => id);
  assert.deepEqual(fromPeers, chunks.slice(1));
});

test('a source the node refuses is a final refusal', async (t) => {
  const { lib, node, device } = await world(t);
  const sent = await send(lib, device, DIRECT, bytesOf(3000, 56));
  const other = await reader(t, lib, { node });
  const from = { chat: DIRECT, operation: sent.opId };
  const file = await other.service.copy(GROUP, { ...sent.item, from });
  node.fault = async (step) => {
    if (step === 'copy') throw kit.coded('protected/missing');
  };
  const opId = lib.ids.randomId();
  await other.service.seal(GROUP, opId, [file]);
  await assert.rejects(other.service.stage(GROUP, opId), {
    code: 'files/unavailable',
  });
});
