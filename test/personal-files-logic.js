'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/account-build.js');
const kit = require('./fixtures/files-kit.js');
const { createPersonalNode } = require('./fixtures/personal-node.js');
const { productStorage } = require('./fixtures/storage.js');
const { createUntil } = require('./fakes.js');

const STATIC = '../application/static/';
const WAIT_MS = 5000;
const PROFILE = 'profile:main';
const RECORDING = 'recordings:rec-1';

const pause = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const until = createUntil({ waitMs: WAIT_MS, stepMs: 5 });

// The blob calls of one device go over its own connection
const blobsOf = (blobs, client) => {
  const nodeBlobs = blobs.blobsFor();
  const guard =
    (call) =>
    async (...args) => {
      if (!client.online) throw kit.coded('sync/offline');
      return call(...args);
    };
  return {
    ...nodeBlobs,
    available: () => client.online && nodeBlobs.available(),
    putBytes: guard(nodeBlobs.putBytes),
    copy: guard(nodeBlobs.copy),
    get: guard(nodeBlobs.get),
  };
};

const setup = async (t) => {
  const lib = await build.load();
  const fileLib = await kit.load();
  const alice = await build.createUser(lib, 'alice');
  await alice.add('b', 'full', 2);
  const accounts = (userId) => (userId === alice.userId ? alice.state() : null);
  const blobs = kit.createNode(fileLib);
  const held = (scope, operation) => blobs.held(scope, operation);
  const node = await createPersonalNode({ accounts, held });
  t.after(() => node.close());
  const { createPersonalSync } = await import(`${STATIC}personal-sync.js`);
  const scope = `personal:${alice.userId}`;
  // A device as the worker makes it: the list takes the file service,
  // whose keys of the own scope come from the list; the same `files`
  // after `close` is the same device after a restart
  const deviceOf = async (label, options = {}) => {
    const { files = kit.lastingFiles(fileLib), wrap = (api) => api } = options;
    const storage = await productStorage({ files });
    const keys = alice.devices[label];
    const client = node.clientOf(alice.userId);
    const reports = [];
    const report = (error) => reports.push(error);
    const own = { userId: alice.userId, deviceId: keys.deviceId };
    let sync = null;
    const service = fileLib.service.createFileService({
      storage,
      account: async () => own,
      keyOf: (chat, operation, blob) => sync.keyOf(chat, operation, blob),
      nodeBlobs: blobsOf(blobs, client),
      report,
    });
    sync = createPersonalSync({
      storage,
      node: wrap(client.api),
      files: service,
      report,
      account: async () => ({
        ...own,
        state: alice.state(),
        signPrivate: keys.keys.signPrivate,
        seed: async (number) => alice.seedOf(number),
      }),
    });
    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      await sync.stop();
      await storage.close();
    };
    t.after(close);
    await sync.start();
    return { label, files, client, service, sync, reports, close };
  };
  return { userId: alice.userId, blobs, node, scope, deviceOf };
};

const hold = (ctx, device, bytes, meta) => {
  const holder = { service: device.service };
  return kit.holdBytes(holder, ctx.scope, bytes, meta);
};

const valueOf = async (device, entity, target) => {
  const page = await device.sync.api.query({ entity, target });
  return page.items[0]?.value ?? null;
};

const isSettled = async (device, target) => {
  const isPending = await device.sync.isPending(target);
  return !isPending;
};

const avatar = (file) => ({
  entity: 'profile',
  target: PROFILE,
  fields: { avatar: file },
});

const recording = (fields) => ({
  entity: 'recordings',
  target: RECORDING,
  fields,
});

const bytesAt = async (device, source, field) => {
  const file = source.files[field];
  const route = { ...source.from, ...file };
  return kit.readAll(device, route, file.size);
};

test('an avatar set on one device is shown on the other', async (t) => {
  const ctx = await setup(t);
  const a = await ctx.deviceOf('a');
  const bytes = kit.bytesOf(70_000, 3);
  const meta = { name: 'me.jpg', mime: 'image/jpeg' };
  const file = await hold(ctx, a, bytes, meta);
  await a.sync.api.mutate(avatar(file));
  const shown = await valueOf(a, 'profile', PROFILE);
  assert.equal(shown.avatar.local, file.local);
  await until(() => isSettled(a, PROFILE), 'the avatar');
  const sealed = (await valueOf(a, 'profile', PROFILE)).avatar;
  assert.equal(sealed.local, undefined);
  assert.equal(sealed.size, bytes.length);
  const source = await a.sync.sourceOf('profile', PROFILE);
  assert.equal(source.from.chat, ctx.scope);
  assert.deepEqual(source.files, { avatar: sealed });
  const parts = ctx.blobs.held(ctx.scope, source.from.operation);
  assert.ok(parts.includes(sealed.blob));

  const b = await ctx.deviceOf('b');
  await b.sync.reconnected();
  const isShown = async () =>
    (await valueOf(b, 'profile', PROFILE))?.avatar?.blob === sealed.blob;
  await until(isShown, 'the avatar on b');
  assert.deepEqual(await b.sync.sourceOf('profile', PROFILE), source);
  const { viewOf } = await import(`${STATIC}personal-merge.js`);
  const { OwnProfile } = await import(`${STATIC}own-profile.js`);
  const { routeOf } = await import(`${STATIC}file-playback.js`);
  const args = { entity: 'profile', target: PROFILE };
  const { items } = await b.sync.api.query(args);
  const profile = viewOf('profile', { profile: items });
  assert.equal(profile.operation, source.from.operation);
  const own = new OwnProfile({
    userId: ctx.userId,
    api: { protectedfiles: b.service.api },
    updateInterface() {},
    scheduleRender() {},
  });
  own.apply(profile.avatar, profile.operation);
  await until(() => own.photo, 'the profile photo');
  const route = routeOf(new URL(own.photo, 'https://x.test'));
  assert.equal(route.operation, source.from.operation);
  assert.equal(route.blob, sealed.blob);
  assert.deepEqual(await bytesAt(b, source, 'avatar'), Buffer.from(bytes));
  assert.deepEqual(ctx.node.refused, []);
  assert.deepEqual([...a.reports, ...b.reports], []);
});

test('a stored file comes only from the node', async (t) => {
  const ctx = await setup(t);
  const a = await ctx.deviceOf('a');
  const file = await hold(ctx, a, kit.bytesOf(1000, 4), { name: 'x.png' });
  await a.sync.api.mutate(avatar(file));
  await until(() => isSettled(a, PROFILE), 'the avatar');
  const { avatar: stored } = await valueOf(a, 'profile', PROFILE);
  const other = { ...stored, blob: 'f'.repeat(64) };
  await assert.rejects(a.sync.api.mutate(avatar(other)), {
    code: 'personal/files',
  });
  assert.equal(await a.sync.sourceOf('contacts', PROFILE), null);
  assert.equal(await a.sync.sourceOf('recordings', RECORDING), null);
});

// The node takes an append while `closed`, and its answer waits
const gateOf = () => {
  const gate = { closed: true, held: 0 };
  const opened = new Promise((resolve) => {
    gate.open = resolve;
  });
  gate.wrap = (api) => ({
    online: () => api.online(),
    call: async (method, args) => {
      const result = await api.call(method, args);
      if (method === 'chats/append' && gate.closed) {
        gate.held++;
        await opened;
      }
      return result;
    },
  });
  return gate;
};

test('a new avatar waits for the one on its way', async (t) => {
  const ctx = await setup(t);
  const gate = gateOf();
  const a = await ctx.deviceOf('a', { wrap: gate.wrap });
  const before = await hold(ctx, a, kit.bytesOf(4000, 8), { name: 'a.png' });
  await a.sync.api.mutate(avatar(before));
  await until(() => gate.held === 1, 'the first avatar on the node');
  const bytes = kit.bytesOf(6000, 9);
  const after = await hold(ctx, a, bytes, { name: 'b.png' });
  await a.sync.api.mutate(avatar(after));
  assert.equal(
    (await valueOf(a, 'profile', PROFILE)).avatar.local,
    after.local,
  );
  gate.closed = false;
  gate.open();
  await until(() => isSettled(a, PROFILE), 'the second avatar');
  const source = await a.sync.sourceOf('profile', PROFILE);
  assert.equal(source.files.avatar.size, bytes.length);
  assert.equal(ctx.node.listOf(ctx.userId).index.size, 1);
  const b = await ctx.deviceOf('b');
  await b.sync.reconnected();
  const isShown = async () =>
    (await valueOf(b, 'profile', PROFILE))?.avatar?.blob ===
    source.files.avatar.blob;
  await until(isShown, 'the second avatar on b');
  assert.deepEqual(await bytesAt(b, source, 'avatar'), Buffer.from(bytes));
  assert.deepEqual(ctx.node.refused, []);
  assert.deepEqual(a.reports, []);
});

test('a change while the file is on its way copies it after', async (t) => {
  const ctx = await setup(t);
  const gate = gateOf();
  const a = await ctx.deviceOf('a', { wrap: gate.wrap });
  const bytes = kit.bytesOf(4000, 10);
  const file = await hold(ctx, a, bytes, { name: 'a.png' });
  await a.sync.api.mutate(avatar(file));
  await until(() => gate.held === 1, 'the avatar on the node');
  await a.sync.api.mutate({ ...avatar(file), fields: { nick: 'Al' } });
  gate.closed = false;
  gate.open();
  await until(() => isSettled(a, PROFILE), 'the nick');
  const value = await valueOf(a, 'profile', PROFILE);
  assert.equal(value.nick, 'Al');
  const source = await a.sync.sourceOf('profile', PROFILE);
  assert.deepEqual(source.files, { avatar: value.avatar });
  assert.equal(ctx.blobs.copies.length, 1);
  const b = await ctx.deviceOf('b');
  await b.sync.reconnected();
  const isShown = async () =>
    (await valueOf(b, 'profile', PROFILE))?.nick === 'Al';
  await until(isShown, 'the nick on b');
  assert.deepEqual(await bytesAt(b, source, 'avatar'), Buffer.from(bytes));
  assert.deepEqual(ctx.node.refused, []);
  assert.deepEqual(a.reports, []);
});

test('an avatar set offline goes with its bytes later', async (t) => {
  const ctx = await setup(t);
  const a = await ctx.deviceOf('a');
  a.client.online = false;
  const bytes = kit.bytesOf(5000, 5);
  const file = await hold(ctx, a, bytes, { name: 'me.png' });
  await a.sync.api.mutate(avatar(file));
  await pause(50);
  assert.equal((await valueOf(a, 'profile', PROFILE)).avatar.local, file.local);
  assert.equal(await a.sync.isPending(PROFILE), true);
  assert.equal(await a.sync.sourceOf('profile', PROFILE), null);
  assert.equal(ctx.blobs.stored.length, 0);
  assert.equal(ctx.node.listOf(ctx.userId).index.size, 0);

  a.client.online = true;
  await a.sync.reconnected();
  await until(() => isSettled(a, PROFILE), 'the avatar');
  const source = await a.sync.sourceOf('profile', PROFILE);
  const b = await ctx.deviceOf('b');
  await b.sync.reconnected();
  const isShown = async () =>
    (await valueOf(b, 'profile', PROFILE))?.avatar?.blob ===
    source.files.avatar.blob;
  await until(isShown, 'the avatar on b');
  assert.deepEqual(await bytesAt(b, source, 'avatar'), Buffer.from(bytes));
  assert.deepEqual(ctx.node.refused, []);
});

test('a recording broken off by a restart goes on as it was', async (t) => {
  const ctx = await setup(t);
  const first = await ctx.deviceOf('a');
  const bytes = kit.bytesOf(2 * kit.MIB + 5000, 6);
  const meta = { name: 'Call', mime: 'video/webm' };
  const file = await hold(ctx, first, bytes, meta);
  let puts = 0;
  ctx.blobs.fault = async (step) => {
    if (step === 'put' && ++puts === 2) throw new Error('crash');
  };
  const fields = { name: 'Call', kind: 'recording', file, duration: 9, at: 1 };
  await first.sync.api.mutate(recording(fields));
  await until(() => puts >= 2, 'the broken upload');
  const partial = ctx.blobs.stored.map(({ id }) => id);
  assert.equal(partial.length, 1);
  await first.close();
  ctx.blobs.fault = null;

  const second = await ctx.deviceOf('a', { files: first.files });
  await until(() => isSettled(second, RECORDING), 'the recording');
  const source = await second.sync.sourceOf('recordings', RECORDING);
  const { operation } = source.from;
  const operations = new Set(ctx.blobs.writes.map((one) => one.operation));
  assert.deepEqual([...operations], [operation]);
  const duplicates = ctx.blobs.duplicates.map(({ id }) => id);
  assert.deepEqual(duplicates, partial);
  const b = await ctx.deviceOf('b');
  await b.sync.reconnected();
  const isShown = async () =>
    (await valueOf(b, 'recordings', RECORDING))?.file?.blob ===
    source.files.file.blob;
  await until(isShown, 'the recording on b');
  assert.deepEqual(await bytesAt(b, source, 'file'), Buffer.from(bytes));
  assert.deepEqual(ctx.node.refused, []);
});

test('a renamed recording keeps its file without its bytes', async (t) => {
  const ctx = await setup(t);
  const a = await ctx.deviceOf('a');
  const bytes = kit.bytesOf(90_000, 7);
  const file = await hold(ctx, a, bytes, { name: 'Call', mime: 'video/webm' });
  const fields = { name: 'Call', kind: 'recording', file, duration: 9, at: 1 };
  await a.sync.api.mutate(recording(fields));
  await until(() => isSettled(a, RECORDING), 'the recording');
  const first = await a.sync.sourceOf('recordings', RECORDING);
  const writes = ctx.blobs.writes.length;

  await a.sync.api.mutate(recording({ name: 'Standup' }));
  await until(() => isSettled(a, RECORDING), 'the new name');
  const second = await a.sync.sourceOf('recordings', RECORDING);
  assert.notEqual(second.from.operation, first.from.operation);
  assert.deepEqual(second.files, first.files);
  assert.equal(ctx.blobs.writes.length, writes);
  assert.equal(ctx.blobs.copies.length, 1);
  const [copy] = ctx.blobs.copies;
  assert.deepEqual(copy.from, first.from);
  assert.equal(copy.operation, second.from.operation);

  const b = await ctx.deviceOf('b');
  await b.sync.reconnected();
  const isShown = async () =>
    (await valueOf(b, 'recordings', RECORDING))?.name === 'Standup';
  await until(isShown, 'the new name on b');
  const entity = 'recordings';
  for (const args of [{}, { target: RECORDING }, { targets: [RECORDING] }]) {
    const { items } = await b.sync.api.query({ entity, ...args });
    const { operation, file } = items[0].value;
    assert.equal(operation, second.from.operation);
    assert.deepEqual(file, first.files.file);
  }
  assert.deepEqual(await bytesAt(b, second, 'file'), Buffer.from(bytes));
  assert.deepEqual(ctx.node.refused, []);
  assert.deepEqual(a.reports, []);
});

test('a change told during a failed sync is read at once', async (t) => {
  const ctx = await setup(t);
  const other = await ctx.deviceOf('b');
  let hold = null;
  const wrap = (api) => ({
    ...api,
    call: async (method, args) => {
      if (hold === null || method !== 'chats/read') {
        return api.call(method, args);
      }
      const { asked, answer } = hold;
      hold = null;
      asked.resolve();
      return answer.promise;
    },
  });
  const device = await ctx.deviceOf('a', { wrap });
  const change = (nick) =>
    other.sync.api.mutate({
      entity: 'profile',
      target: PROFILE,
      fields: { nick },
    });
  await change('First');
  await until(() => isSettled(other, PROFILE));
  const asked = Promise.withResolvers();
  const answer = Promise.withResolvers();
  hold = { asked, answer };
  const first = device.sync.reconnected();
  await asked.promise;
  const second = device.sync.reconnected();
  await pause(20);
  answer.reject(kit.coded('chats/denied'));
  await Promise.all([first, second]);
  assert.equal((await valueOf(device, 'profile', PROFILE))?.nick, 'First');
});
