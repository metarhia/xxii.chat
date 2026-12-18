'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');

const load = () => import('../application/static/file-swarm.js');

const fileOf = (count, size = 4096) => {
  const chunks = Array.from({ length: count }, (_, index) =>
    new Uint8Array(size).fill(index + 1),
  );
  const ids = chunks.map((bytes) =>
    createHash('sha256').update(bytes).digest('hex'),
  );
  return { chunks, ids };
};

const nodeOf = (file, delay = 2) => {
  const node = {
    reads: [],
    online: true,
    get: async (index) => {
      node.reads.push(index);
      await sleep(delay);
      return node.online ? file.chunks[index] : null;
    },
  };
  return node;
};

const viewerOf = async (file, node, options = {}) => {
  const { createFileSwarm } = await load();
  const viewer = { name: options.name ?? 'v', linked: new Map(), dropped: [] };
  viewer.swarm = createFileSwarm({
    ids: file.ids,
    node: node.get,
    nodeTime: 10,
    give: options.give ?? true,
    announce: (message) => {
      for (const other of viewer.linked.values()) {
        other.swarm.receive(viewer.name, message);
      }
    },
    onDrop: (id) => {
      viewer.dropped.push(id);
      viewer.linked.delete(id);
    },
  });
  return viewer;
};

const link = (a, b, delay = 2) => {
  const ask = (from) => ({
    get: async (index) => {
      await sleep(delay);
      return from.swarm.serve(index);
    },
  });
  a.swarm.add(b.name, ask(b));
  b.swarm.add(a.name, ask(a));
  a.linked.set(b.name, b);
  b.linked.set(a.name, a);
  a.swarm.receive(b.name, b.swarm.state());
  b.swarm.receive(a.name, a.swarm.state());
};

const seederOf = async (file, node) => {
  const seeder = await viewerOf(file, node, { name: 'seed' });
  for (let index = 0; index < file.ids.length; index++) {
    await seeder.swarm.get(index, { budget: 0 });
  }
  node.reads.length = 0;
  return seeder;
};

const play = async (viewer, file, from = 0, budget = 1000) => {
  const got = [];
  for (let index = from; index < file.ids.length; index++) {
    const wait = index === from ? 0 : budget;
    got.push(await viewer.swarm.get(index, { budget: wait }));
  }
  return got;
};

test('when peers have all, the node gives only the start', async () => {
  const file = fileOf(12);
  const node = nodeOf(file);
  const seeder = await seederOf(file, node);
  const viewer = await viewerOf(file, node);
  link(viewer, seeder);
  const got = await play(viewer, file);
  assert.deepEqual(got, file.chunks);
  assert.deepEqual(node.reads, [0]);
  assert.equal(viewer.swarm.stats.node, 4096);
  assert.equal(viewer.swarm.stats.peers, 11 * 4096);
});

test('when the only peer goes, playback goes on from the node', async () => {
  const file = fileOf(10);
  const node = nodeOf(file);
  const seeder = await seederOf(file, node);
  const viewer = await viewerOf(file, node);
  link(viewer, seeder);
  const got = [];
  for (let index = 0; index < 4; index++) {
    got.push(await viewer.swarm.get(index, { budget: index ? 1000 : 0 }));
  }
  viewer.swarm.peers([]);
  for (let index = 4; index < 10; index++) {
    got.push(await viewer.swarm.get(index, { budget: 1000 }));
  }
  assert.deepEqual(got, file.chunks);
  assert.ok(node.reads.includes(9));
  assert.ok(!node.reads.includes(1));
});

test('a false chunk drops the viewer that gave it', async () => {
  const file = fileOf(4);
  const node = nodeOf(file);
  const viewer = await viewerOf(file, node);
  const liar = { get: async () => new Uint8Array(4096).fill(9) };
  viewer.swarm.add('liar', liar);
  viewer.swarm.receive('liar', { full: true, indices: [0, 1, 2, 3] });
  const bytes = await viewer.swarm.get(1, { budget: 1000 });
  assert.deepEqual(bytes, file.chunks[1]);
  assert.deepEqual(viewer.dropped, ['liar']);
  assert.deepEqual(node.reads, [1]);
  assert.equal(viewer.swarm.receive('liar', { have: 2 }), false);
});

test('a withdrawn link gives nothing', async () => {
  const file = fileOf(4);
  const node = nodeOf(file);
  const seeder = await seederOf(file, node);
  const viewer = await viewerOf(file, node);
  link(viewer, seeder);
  assert.deepEqual(await viewer.swarm.get(0), file.chunks[0]);
  viewer.swarm.peers([]);
  node.online = false;
  await assert.rejects(viewer.swarm.get(2, { budget: 1000 }), {
    code: 'file/unavailable',
  });
  viewer.swarm.close();
  await assert.rejects(viewer.swarm.get(0), { code: 'file/unavailable' });
});

test('a viewer saving data takes and does not give', async () => {
  const file = fileOf(3);
  const node = nodeOf(file);
  const seeder = await seederOf(file, node);
  const saver = await viewerOf(file, node, { name: 'saver', give: false });
  link(saver, seeder);
  await play(saver, file);
  assert.equal(saver.swarm.serve(1), null);
  assert.deepEqual(saver.swarm.state(), { full: false, indices: [] });
  assert.equal(saver.swarm.stats.served, 0);
});

test('a group waits for the member who takes a chunk', async () => {
  const file = fileOf(6);
  const node = nodeOf(file, 20);
  const first = await viewerOf(file, node, { name: 'a' });
  const second = await viewerOf(file, node, { name: 'b' });
  link(first, second);
  const taken = first.swarm.get(5, { budget: 1000 });
  await sleep(1);
  const waited = second.swarm.get(5, { budget: 1000 });
  assert.deepEqual(await taken, file.chunks[5]);
  assert.deepEqual(await waited, file.chunks[5]);
  assert.deepEqual(node.reads, [5]);
  assert.equal(second.swarm.stats.peers, 4096);
  const late = second.swarm.get(4, { budget: 0 });
  assert.deepEqual(await late, file.chunks[4]);
  assert.deepEqual(node.reads, [5, 4]);
});

test('chunks are fetched once and the store is bounded', async () => {
  const { createChunkStore } = await load();
  const store = createChunkStore(3 * 4096);
  const file = fileOf(5);
  const node = nodeOf(file);
  const viewer = await viewerOf(file, node);
  const { createFileSwarm } = await load();
  const swarm = createFileSwarm({ ids: file.ids, node: node.get, store });
  const both = [swarm.get(2), swarm.get(2)];
  assert.deepEqual(await Promise.all(both), [file.chunks[2], file.chunks[2]]);
  assert.deepEqual(node.reads, [2]);
  for (let index = 0; index < 5; index++) await swarm.get(index);
  assert.deepEqual(store.indices(), [2, 3, 4]);
  await assert.rejects(swarm.get(5), { code: 'file/chunk' });
  assert.equal(viewer.swarm.serve(7), null);
});

const slowNodeOf = (file, delay) => {
  const reads = [];
  const get = (index, id, signal) =>
    new Promise((resolve, reject) => {
      reads.push(index);
      const timer = setTimeout(() => resolve(file.chunks[index]), delay);
      const stop = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      signal.addEventListener('abort', stop, { once: true });
    });
  return { reads, get };
};

const mute = {
  get: (index, signal) =>
    new Promise((resolve, reject) => {
      const stop = () => reject(signal.reason);
      signal.addEventListener('abort', stop, { once: true });
    }),
};

test('one who leaves stops neither the others nor a later one', async () => {
  const { createFileSwarm } = await load();
  const file = fileOf(2);
  const node = slowNodeOf(file, 30);
  const swarm = createFileSwarm({ ids: file.ids, node: node.get });
  const leave = new AbortController();
  const left = swarm.get(1, { signal: leave.signal });
  const stay = swarm.get(1);
  await sleep(5);
  leave.abort();
  await assert.rejects(left, { name: 'AbortError' });
  assert.deepEqual(await stay, file.chunks[1]);
  assert.deepEqual(node.reads, [1]);
  const seek = new AbortController();
  const gone = swarm.get(0, { signal: seek.signal });
  await sleep(5);
  seek.abort();
  await assert.rejects(gone, { name: 'AbortError' });
  assert.deepEqual(await swarm.get(0), file.chunks[0]);
  assert.deepEqual(node.reads, [1, 0, 0]);
});

test('an error of the node asks the viewers before it is given', async () => {
  const file = fileOf(3);
  const node = nodeOf(file);
  const seeder = await seederOf(file, node);
  const busy = {
    reads: [],
    get: async (index) => {
      busy.reads.push(index);
      throw Object.assign(new Error('busy'), { code: 'blob/busy' });
    },
  };
  const viewer = await viewerOf(file, busy);
  link(viewer, seeder);
  assert.deepEqual(await viewer.swarm.get(1), file.chunks[1]);
  node.online = false;
  const away = await viewerOf(file, node, { name: 'w' });
  link(away, seeder);
  assert.deepEqual(await away.swarm.get(2), file.chunks[2]);
  viewer.swarm.peers([]);
  await assert.rejects(viewer.swarm.get(0), { code: 'blob/busy' });
  assert.deepEqual(busy.reads, [1, 0]);
});

test('a silent viewer is asked with a limit and then dropped', async () => {
  const { createFileSwarm, SILENT } = await load();
  const file = fileOf(6);
  const node = nodeOf(file);
  const dropped = [];
  const swarm = createFileSwarm({
    ids: file.ids,
    node: node.get,
    nodeTime: 10,
    askTime: 20,
    onDrop: (id) => dropped.push(id),
  });
  swarm.add('mute', mute);
  swarm.receive('mute', { full: true, indices: [] });
  assert.deepEqual(await swarm.get(0), file.chunks[0]);
  for (let index = 1; index <= SILENT; index++) {
    const started = Date.now();
    const bytes = await swarm.get(index, { budget: 1000 });
    assert.deepEqual(bytes, file.chunks[index]);
    assert.ok(Date.now() - started < 500);
  }
  assert.deepEqual(dropped, ['mute']);
  assert.deepEqual(node.reads, [0, 1, 2, 3]);
});

test('a caller with no time hurries a patient request', async () => {
  const { createFileSwarm } = await load();
  const file = fileOf(2);
  const node = nodeOf(file);
  const dropped = [];
  const swarm = createFileSwarm({
    ids: file.ids,
    node: node.get,
    nodeTime: 10,
    askTime: 5000,
    onDrop: (id) => dropped.push(id),
  });
  swarm.add('mute', mute);
  swarm.receive('mute', { full: true, indices: [] });
  const started = Date.now();
  const patient = swarm.get(1, { budget: 5000 });
  await sleep(5);
  const urgent = swarm.get(1);
  assert.deepEqual(await urgent, file.chunks[1]);
  assert.deepEqual(await patient, file.chunks[1]);
  assert.ok(Date.now() - started < 500);
  assert.deepEqual(node.reads, [1]);
  assert.deepEqual(dropped, []);
  swarm.close();
});

test('a slow viewer of a large chunk gets time, not silence', async () => {
  const { createFileSwarm } = await load();
  const file = fileOf(6);
  const node = nodeOf(file);
  const dropped = [];
  const slow = {
    get: async (index, signal) => {
      await sleep(60, null, { signal });
      return file.chunks[index];
    },
  };
  const swarm = createFileSwarm({
    ids: file.ids,
    node: node.get,
    nodeTime: 10,
    askTime: 20,
    sizes: () => 256 * 100,
    onDrop: (id) => dropped.push(id),
  });
  swarm.add('slow', slow);
  swarm.receive('slow', { full: true, indices: [] });
  assert.deepEqual(await swarm.get(1, { budget: 1000 }), file.chunks[1]);
  assert.deepEqual(node.reads, []);
  for (let index = 2; index < 6; index++) {
    const bytes = await swarm.get(index, { budget: 40 });
    assert.deepEqual(bytes, file.chunks[index]);
  }
  assert.deepEqual(dropped, []);
  swarm.close();
});
