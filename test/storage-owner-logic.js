'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { productStorage } = require('./fixtures/storage.js');

const loadLifecycle = () => import('../application/static/owner-lifecycle.js');
const loadCommands = () => import('../application/static/storage-commands.js');

const { setTimeout: settle } = require('node:timers/promises');

const closedOwner = () =>
  Object.assign(new Error('Storage owner closed'), { code: 'ECLOSED' });

const fakeWorker = () => {
  const events = new EventTarget();
  const announcements = new EventTarget();
  const page = { ports: [] };
  announcements.addEventListener('owner', () => {
    const port = { closed: false };
    page.ports.push(port);
    events.dispatchEvent(new CustomEvent('message', { detail: port }));
  });
  return { events, announcements, page };
};

const fakeOwner = (openOwner, sw) => {
  const lifetime = new AbortController();
  let opening = null;
  let closing = null;
  let value = null;
  const listening = new AbortController();
  const owner = {
    opened: 0,
    refused: 0,
    attached: [],
    signal: lifetime.signal,
    ready() {
      if (closing) return Promise.reject(closedOwner());
      opening ??= Promise.resolve().then(async () => {
        owner.opened++;
        const context = { files: { owner }, generation: owner.opened };
        value = await openOwner(context);
        sw.announcements.dispatchEvent(new Event('owner'));
      });
      return opening;
    },
    end(reason) {
      owner.close(reason);
    },
    close(reason = closedOwner()) {
      closing ??= (async () => {
        lifetime.abort(reason);
        try {
          await value?.close();
        } finally {
          listening.abort();
        }
      })();
      return closing;
    },
  };
  const receive = ({ detail: port }) => {
    if (closing) {
      port.closed = true;
      owner.refused++;
      return;
    }
    owner.ready().then(() => {
      if (!port.closed) owner.attached.push(port);
    });
  };
  const { signal } = listening;
  sw.events.addEventListener('message', receive, { signal });
  return owner;
};

const lifecycleOf = (lifecycle, options = {}) => {
  const { resume = async () => {}, teardown = 0 } = options;
  const sw = fakeWorker();
  const owners = [];
  const services = [];
  const reports = [];
  const created = lifecycle.createOwnerLifecycle({
    install: (openOwner) => {
      const owner = fakeOwner(openOwner, sw);
      owners.push(owner);
      return owner;
    },
    open: async ({ files }) => {
      let closing = null;
      const item = {
        files,
        closed: 0,
        close: () => {
          closing ??= settle(teardown).then(() => {
            item.closed++;
          });
          return closing;
        },
      };
      services.push(item);
      return item;
    },
    resume,
    report: (error) => reports.push(error),
  });
  return { created, owners, services, reports, sw };
};

const stale = () => Object.assign(new Error('replaced'), { code: 'ESTALE' });

test('an ended incarnation closes its services and reinstalls', async () => {
  const lifecycle = await loadLifecycle();
  const resumed = [];
  const resume = async (services) => resumed.push(services);
  const { created, owners, services } = lifecycleOf(lifecycle, { resume });
  created.start();
  created.start();
  assert.equal(owners.length, 1);
  const first = await created.ready();
  assert.equal(first, services[0]);
  assert.equal(await created.ready(), first);
  owners[0].end(stale());
  const second = await created.ready();
  assert.equal(first.closed, 1);
  assert.equal(owners.length, 2);
  assert.equal(second, services[1]);
  assert.notEqual(second, first);
  await settle();
  assert.deepEqual(resumed, [services[1]]);
  assert.equal(owners[1].opened, 1);
  owners[0].end();
  await settle();
  assert.equal(owners.length, 2);
});

test('an incarnation that never opened is installed again lazily', async () => {
  const lifecycle = await loadLifecycle();
  const resumed = [];
  const resume = async (services) => resumed.push(services);
  const { created, owners, services } = lifecycleOf(lifecycle, { resume });
  created.start();
  owners[0].end();
  await settle();
  assert.equal(owners.length, 2);
  assert.deepEqual(resumed, []);
  assert.equal(owners[1].opened, 0);
  assert.equal(await created.ready(), services[0]);
});

test('a retired lifecycle gives its storage back for good', async () => {
  const lifecycle = await loadLifecycle();
  const resumed = [];
  const resume = async (services) => resumed.push(services);
  const { created, owners, services } = lifecycleOf(lifecycle, { resume });
  await created.ready();
  await created.retire();
  assert.equal(owners[0].signal.aborted, true);
  assert.equal(services[0].closed, 1);
  await assert.rejects(created.ready(), { code: 'ECLOSED' });
  created.start();
  owners[0].end(stale());
  await settle();
  assert.equal(owners.length, 1);
  assert.equal(owners[0].opened, 1);
  assert.deepEqual(resumed, []);
});

test('a successor after a slow teardown gets the executor', async () => {
  const lifecycle = await loadLifecycle();
  const teardown = 1500;
  const { created, owners, services, sw } = lifecycleOf(lifecycle, {
    teardown,
  });
  created.start();
  await created.ready();
  await settle();
  assert.equal(owners[0].attached.length, 1);
  const ended = Date.now();
  owners[0].end(stale());
  await settle(100);
  assert.equal(owners.length, 1);
  const waiting = created.ready();
  const second = await waiting;
  assert.ok(Date.now() - ended >= teardown - 50);
  assert.equal(services[0].closed, 1);
  assert.equal(owners.length, 2);
  assert.equal(second, services[1]);
  await settle(10);
  assert.equal(owners[1].attached.length, 1);
  assert.equal(owners[1].attached[0], sw.page.ports.at(-1));
  assert.equal(sw.page.ports.at(-1).closed, false);
  assert.equal(owners[0].refused, 0);
});

const routerCall = (port) => {
  let sequence = 0;
  const waiting = new Map();
  port.onmessage = ({ data }) => {
    const packet = JSON.parse(data);
    waiting.get(packet.id)?.(packet);
    waiting.delete(packet.id);
  };
  return (method, args) => {
    const id = String(++sequence);
    const reply = new Promise((resolve) => {
      waiting.set(id, resolve);
    });
    port.postMessage(JSON.stringify({ type: 'call', id, method, args }));
    return reply;
  };
};

const owned = (fields) => ({
  removers: [],
  stops: [],
  lifetime: new AbortController(),
  ...fields,
});

test('closing services stops modules and leaves the storage', async () => {
  const { closeServices } = await loadLifecycle();
  const steps = [];
  const removers = [() => steps.push('chat'), () => steps.push('upstream')];
  const transfer = {
    close: async (options) => {
      assert.equal(options, undefined);
      steps.push('transfer');
    },
  };
  const storage = { close: async () => steps.push('storage') };
  const stops = [
    () => steps.push('video'),
    async () => {
      await settle(5);
      steps.push('personal');
    },
  ];
  const resources = owned({ storage, transfer, removers, stops });
  const close = closeServices(resources);
  const closing = close();
  assert.equal(close(), closing);
  assert.equal(resources.lifetime.signal.aborted, true);
  await closing;
  assert.deepEqual(steps, [
    'transfer',
    'upstream',
    'chat',
    'personal',
    'video',
  ]);
  assert.equal(removers.length, 0);
  assert.equal(stops.length, 0);
});

test('a failing stop does not keep the rest running', async () => {
  const { closeServices } = await loadLifecycle();
  let closed = false;
  let removed = false;
  let stopped = false;
  const transfer = { close: async () => assert.fail('transfer close') };
  const storage = { close: async () => (closed = true) };
  const removers = [() => (removed = true)];
  const stops = [() => (stopped = true), () => assert.fail('stop failed')];
  const resources = owned({ storage, transfer, removers, stops });
  await assert.rejects(closeServices(resources)(), /transfer close/);
  assert.equal(removed, true);
  assert.equal(stopped, true);
  assert.equal(closed, false);
});

test('a failed removal still unregisters and stops the rest', async () => {
  const { closeServices } = await loadLifecycle();
  const steps = [];
  const removers = [() => steps.push('chat'), () => assert.fail('remove')];
  const stops = [() => steps.push('personal')];
  const close = closeServices(owned({ removers, stops }));
  await assert.rejects(close(), /remove/);
  assert.deepEqual(steps, ['chat', 'personal']);
});

test('a failed composition stops what it started', async (t) => {
  const { MetacomRouter } = require('metacom/lib/router.js');
  const { composeServices } = await loadLifecycle();
  const { createPeerTransfer } =
    await import('../application/static/peer-transfer.js');
  const router = new MetacomRouter({ localIntrospection: true });
  t.after(() => router.close());
  const { port1, port2 } = new MessageChannel();
  t.after(() => port2.close());
  router.attach(port1, { id: 'tab' });
  const call = routerCall(port2);
  const storage = await productStorage();
  t.after(() => storage.close());
  let closed = 0;
  const close = storage.close.bind(storage);
  storage.close = async () => {
    closed++;
    await close();
  };
  let transfer = null;
  let stopped = 0;
  const reports = [];
  const composing = composeServices({
    storage,
    proxy: router,
    report: (error) => reports.push(error),
    transfer: (host) => {
      transfer = createPeerTransfer(storage, host);
      const original = transfer.close;
      transfer.close = async (options) => {
        transfer.closed = true;
        return original(options);
      };
      return transfer;
    },
    compose: async (resources) => {
      assert.equal(resources.transfer, transfer);
      resources.host.register('chat', { ping: async () => 'pong' });
      resources.stops.push(() => stopped++);
      const units = ['peerbinary', 'peertransfer', 'chat'];
      const listed = await call('system/introspect', units);
      assert.deepEqual(Object.keys(listed.result).sort(), [...units].sort());
      throw new Error('compose failed');
    },
  });
  await assert.rejects(composing, /compose failed/);
  assert.equal(transfer.closed, true);
  assert.equal(stopped, 1);
  assert.equal(closed, 0);
  assert.deepEqual(reports, []);
  const units = ['peerbinary', 'peertransfer', 'chat'];
  assert.deepEqual((await call('system/introspect', units)).result, {});
  const control = await call('peertransfer/reply', {});
  assert.equal(control.error.code, 503);
});

test('a composition returns services that close as one', async () => {
  const { composeServices } = await loadLifecycle();
  const steps = [];
  const storage = { close: async () => steps.push('storage') };
  const proxy = {
    register: () => () => steps.push('unit'),
    server: { close: () => steps.push('node') },
  };
  const services = await composeServices({
    storage,
    proxy,
    report: assert.fail,
    transfer: () => ({ close: async () => steps.push('transfer') }),
    compose: async ({ host, stops, lifetime }) => {
      host.register('chat', {});
      stops.push(() => steps.push('stop'));
      return { lifetime, start: () => {} };
    },
  });
  assert.equal(services.lifetime.signal.aborted, false);
  await services.close();
  assert.equal(services.lifetime.signal.aborted, true);
  assert.deepEqual(steps, ['node', 'transfer', 'unit', 'stop']);
});

test('a closed protected relay stops delivering events', async () => {
  const { createProtectedRelay } =
    await import('../application/static/protected-relay.js');
  const api = new EventEmitter();
  api.conversations = async () => ({ items: [], total: 0 });
  const server = { active: true, api: {}, on() {}, load: async () => {} };
  server.api.protected = api;
  const relay = createProtectedRelay(() => server);
  const seen = [];
  relay.onConversation((data) => seen.push(data));
  assert.deepEqual(await relay.conversations({}), { items: [], total: 0 });
  api.emit('conversation', 1);
  relay.close();
  api.emit('conversation', 2);
  assert.deepEqual(seen, [1]);
});

const FENCE = 'test/fence';

const tabEvents = (router, id) => {
  const { port1, port2 } = new MessageChannel();
  const events = [];
  const fences = [];
  port2.onmessage = ({ data }) => {
    const packet = typeof data === 'string' ? JSON.parse(data) : data;
    if (packet.type !== 'event') return;
    if (packet.name === FENCE) fences.shift()?.();
    else events.push(packet.name);
  };
  router.attach(port1, { id });
  const fenced = () =>
    new Promise((resolve) => {
      fences.push(resolve);
    });
  return { events, fenced, close: () => port2.close() };
};

const delivered = (router, tab) => {
  const arrived = tab.fenced();
  router.broadcast(FENCE, {});
  return arrived;
};

test('an unsupported storage is reported to every tab', async (t) => {
  const { MetacomRouter } = require('metacom/lib/router.js');
  const { unsupportedStorage } = await loadLifecycle();
  const router = new MetacomRouter({ localIntrospection: true });
  t.after(() => router.close());
  const early = tabEvents(router, 'early');
  t.after(early.close);
  const state = unsupportedStorage();
  state.attach(router);
  const unsupported = Object.assign(new Error('Unsupported storage metadata'), {
    code: 'ECORRUPT',
  });
  const corrupt = Object.assign(new Error('Bad record'), { code: 'ECORRUPT' });
  await assert.rejects(
    state.guard(async () => assert.fail('busy')),
    /busy/,
  );
  await assert.rejects(
    state.guard(async () => {
      throw corrupt;
    }),
    /Bad record/,
  );
  assert.equal(
    await state.guard(async () => {
      throw unsupported;
    }),
    null,
  );
  await delivered(router, early);
  assert.deepEqual(early.events, ['storage/unsupported']);
  const late = tabEvents(router, 'late');
  t.after(late.close);
  await delivered(router, late);
  assert.deepEqual(late.events, ['storage/unsupported']);
  assert.equal(await state.guard(async () => 'services'), 'services');
  const fresh = tabEvents(router, 'fresh');
  t.after(fresh.close);
  await delivered(router, fresh);
  assert.deepEqual(fresh.events, []);
});

const USER = '11'.repeat(32);
const OTHER_USER = '33'.repeat(32);
const DEVICE = '22'.repeat(32);

const recordingMeta = (id) => ({
  id,
  title: 'Call',
  chat: 'general',
  chatName: '!general',
  call: 'call-1',
  started: 1763300000000,
  mime: 'video/mp4',
  extension: 'mp4',
  options: {},
  people: [],
});

const recordingHarness = async (t) => {
  const { createRecordingStore } =
    await import('../application/static/recording-store.js');
  const { runStorageCommand } = await loadCommands();
  const storage = await productStorage();
  t.after(() => storage.close());
  const who = { userId: USER, deviceId: DEVICE };
  const recordings = createRecordingStore({
    storage,
    account: () => ({ ...who }),
    proxy: { register() {}, port: () => true },
    report: assert.fail,
  });
  const services = { storage, recordings };
  const signal = new AbortController().signal;
  const context = { signal, transfer: [] };
  const session = { client: new EventEmitter(), peerId: 'recorder' };
  const { api } = recordings;
  const run = (input, command = 'recording/write') =>
    runStorageCommand(services, command, input, context);
  const write = (recording, offset, bytes, overwrite = false) =>
    run({ recording, offset, data: new Blob([bytes]), overwrite });
  return {
    who,
    run,
    write,
    services,
    open: (id) => api.open({ recording: id, meta: recordingMeta(id) }, session),
    stage: (recording, size) =>
      api.stage({ recording, size, duration: 1000 }, session),
    call: (method, args) => api[method](args, session),
  };
};

const lengthOf = async (binary, draft) => {
  const file = await binary.open({ ...draft, existing: true });
  try {
    return (await file.progress()).length;
  } finally {
    await file.close();
  }
};

test('recording writes land at the staged offset', async (t) => {
  const harness = await recordingHarness(t);
  const { write, stage, run, call, services } = harness;
  const { draft } = await harness.open('r-1');
  const head = Uint8Array.of(1, 2, 3);
  const tail = Uint8Array.of(4, 5);
  assert.deepEqual(await stage('r-1', head.length), { offset: 0 });
  assert.deepEqual(await write('r-1', 0, head), { length: 3 });
  assert.deepEqual(await stage('r-1', tail.length), { offset: 3 });
  assert.deepEqual(await write('r-1', 3, tail), { length: 5 });
  await assert.rejects(write('r-1', 3, tail), { code: 'ECONFLICT' });
  assert.deepEqual(await write('r-1', 3, tail, true), { length: 5 });
  assert.equal(await lengthOf(services.storage.binary, draft), 5);
  await call('pause', { recording: 'r-1' });
  assert.deepEqual(await stage('r-1', 1), { offset: 5 });
  assert.deepEqual(await write('r-1', 5, Uint8Array.of(6)), { length: 6 });
  await call('close', { recording: 'r-1', duration: 1000 });
  const reference = await call('reference', { recording: 'r-1' });
  const input = { reference, type: 'video/mp4' };
  const blob = await run(input, 'binary/blob');
  assert.equal(blob.type, 'video/mp4');
  assert.deepEqual(
    new Uint8Array(await blob.arrayBuffer()),
    Uint8Array.of(1, 2, 3, 4, 5, 6),
  );
});

test('recording writes are bound to an open staged recording', async (t) => {
  const harness = await recordingHarness(t);
  const { write, stage, call, who, services } = harness;
  const binary = services.storage.binary;
  const { draft } = await harness.open('r-1');
  const one = Uint8Array.of(1);
  const two = Uint8Array.of(1, 2);
  await assert.rejects(write('r-1', 0, one), /not staged/);
  await stage('r-1', 3);
  await assert.rejects(write('r-1', 0, two), /not staged/);
  await assert.rejects(write('r-1', 1, two), /has a gap/);
  await assert.rejects(write('r-1', 0, two, true), /not staged/);
  who.userId = OTHER_USER;
  await assert.rejects(write('r-1', 0, Uint8Array.of(1, 2, 3)), /not open/);
  who.userId = USER;
  await assert.rejects(write('unknown', 0, one), /not open/);
  assert.equal(await lengthOf(binary, draft), 0);
  const { draftKey } = await import('../application/static/binary-io.js');
  const foreign = await draftKey('local:attachments', 'capture-r-1');
  const file = await binary.open(foreign);
  await file.close();
  const data = new Blob([one]);
  const misdirected = { draft: foreign, offset: 0, data, overwrite: true };
  await assert.rejects(harness.run(misdirected), /Invalid recording ID/);
  assert.equal(await lengthOf(binary, foreign), 0);
  await write('r-1', 0, Uint8Array.of(1, 2, 3));
  await call('close', { recording: 'r-1', duration: 1000 });
  await assert.rejects(write('r-1', 0, Uint8Array.of(1, 2, 3)), /not open/);
  await harness.open('r-2');
  await stage('r-2', 1);
  await call('abort', { recording: 'r-2', duration: 0 });
  await assert.rejects(write('r-2', 0, one), /not open/);
});

test('recording writes fail closed', async (t) => {
  const { MAX_WRITE } = await loadCommands();
  const harness = await recordingHarness(t);
  const { run, services } = harness;
  const { draft } = await harness.open('r-1');
  await harness.stage('r-1', 1);
  const data = new Blob([Uint8Array.of(1)]);
  const valid = { recording: 'r-1', offset: 0, data, overwrite: false };
  await assert.rejects(run({ ...valid, recording: 7 }), TypeError);
  await assert.rejects(run({ ...valid, data: Uint8Array.of(1) }), TypeError);
  await assert.rejects(run({ ...valid, data: new Blob([]) }), RangeError);
  const huge = { size: MAX_WRITE + 1 };
  Object.setPrototypeOf(huge, Blob.prototype);
  await assert.rejects(run({ ...valid, data: huge }), RangeError);
  await assert.rejects(run({ ...valid, offset: -1 }), RangeError);
  await assert.rejects(run({ ...valid, offset: 0.5 }), RangeError);
  await assert.rejects(run({ ...valid, overwrite: 1 }), TypeError);
  await assert.rejects(run(null), TypeError);
  await assert.rejects(run(valid, 'binary/open'), /Unknown storage owner/);
  await assert.rejects(run(valid, 'toString'), /Unknown storage owner/);
  const reference = { namespace: 'protected-x', hash: 'x', digest: 'x' };
  await assert.rejects(run({ reference }, 'binary/blob'), TypeError);
  const aborted = new AbortController();
  aborted.abort(new Error('stopped'));
  const { runStorageCommand } = await loadCommands();
  await assert.rejects(
    runStorageCommand(services, 'recording/write', valid, {
      signal: aborted.signal,
      transfer: [],
    }),
    /stopped/,
  );
  assert.equal(await lengthOf(services.storage.binary, draft), 0);
});

test('teardown removes the units that every module registered', async (t) => {
  const { MetacomRouter } = require('metacom/lib/router.js');
  const { closeServices, recordingHost } = await loadLifecycle();
  const { createPeerTransfer } =
    await import('../application/static/peer-transfer.js');
  const router = new MetacomRouter({ localIntrospection: true });
  t.after(() => router.close());
  const { port1, port2 } = new MessageChannel();
  t.after(() => port2.close());
  router.attach(port1, { id: 'tab' });
  const call = routerCall(port2);
  const storage = await productStorage();
  t.after(() => storage.close());
  const removers = [];
  const host = recordingHost(router, removers);
  const transfer = createPeerTransfer(storage, host);
  const resources = owned({ storage, transfer, removers });
  host.register('chat', { ping: async () => 'pong' });
  const units = ['peerbinary', 'peertransfer', 'chat'];
  const before = await call('system/introspect', units);
  assert.deepEqual(Object.keys(before.result).sort(), [...units].sort());
  const served = await call('peerbinary/manifest', { token: 'unknown' });
  assert.notEqual(served.error?.code, 503);
  assert.equal((await call('chat/ping', {})).result, 'pong');
  await closeServices(resources)();
  assert.equal(removers.length, 0);
  const after = await call('system/introspect', units);
  assert.deepEqual(after.result, {});
  const refused = await call('peerbinary/manifest', { token: 'unknown' });
  assert.equal(refused.error.code, 503);
  const control = await call('peertransfer/reply', {});
  assert.equal(control.error.code, 503);
});

test('a refusal of a unit reaches the tab with its code', async (t) => {
  const { MetacomRouter } = require('metacom/lib/router.js');
  const { recordingHost } = await loadLifecycle();
  const { coded } = await import('../application/static/canonical.js');
  const { codedError } = await import('../application/static/coded-error.js');
  const router = new MetacomRouter({});
  t.after(() => router.close());
  const { port1, port2 } = new MessageChannel();
  t.after(() => port2.close());
  router.attach(port1, { id: 'tab' });
  const call = routerCall(port2);
  const host = recordingHost(router, []);
  const refuse = (error) => async () => {
    throw error;
  };
  host.register('devices', {
    name: async ({ name }) => name,
    rename: refuse(coded('device/name')),
    draw: refuse(codedError('studio.error.busy', 'Busy')),
    late: refuse(coded('ETIMEOUT')),
    locked: refuse(coded('ELOCKED')),
    away: refuse(Object.assign(new Error('Away'), { code: 503 })),
    empty: refuse(null),
    broken: async () => null.name,
  });
  assert.equal((await call('devices/name', { name: 'A' })).result, 'A');
  const refused = await call('devices/rename', {});
  assert.deepEqual(refused.error, {
    message: 'device/name',
    code: 'device/name',
  });
  const drawn = await call('devices/draw', {});
  assert.deepEqual(drawn.error, { message: 'Busy', code: 'studio.error.busy' });
  const codes = { late: 408, locked: 500, away: 503, empty: 500, broken: 500 };
  for (const name in codes) {
    const { error } = await call(`devices/${name}`, {});
    assert.equal(error.code, codes[name], name);
  }
});

const fakeNode = () => {
  const node = {
    relayed: [],
    closed: 0,
    active: true,
    protection: null,
    setProxy() {},
    on() {},
    off() {},
    once() {},
    relay(packet, data) {
      node.relayed.push(data);
      return false;
    },
    pending: () => false,
    queued: () => false,
    cancel() {},
    close() {
      node.closed++;
    },
    open: async () => {},
  };
  return node;
};

const tabPort = (port) => {
  const packets = [];
  const waiting = new Map();
  let sequence = 0;
  port.onmessage = ({ data }) => {
    const packet = JSON.parse(data);
    packets.push(packet);
    waiting.get(packet.id)?.(packet);
    waiting.delete(packet.id);
  };
  const post = (packet) => port.postMessage(JSON.stringify(packet));
  const call = (method, args, options = {}) => {
    const id = String(++sequence);
    const { promise, resolve } = Promise.withResolvers();
    waiting.set(id, resolve);
    post({ type: 'call', id, method, args, ...options });
    return promise;
  };
  return { packets, post, call };
};

const limitedRouter = async (t) => {
  const { MetacomRouter } = require('metacom/lib/router.js');
  const { NODE_UNITS } = await loadLifecycle();
  const node = fakeNode();
  const forwards = (unit) => NODE_UNITS.has(unit);
  const options = { upstream: node, localStreams: true, forwards };
  const router = new MetacomRouter(options);
  t.after(() => router.close());
  const { port1, port2 } = new MessageChannel();
  t.after(() => port2.close());
  router.attach(port1, { id: 'tab' });
  return { node, router, port: port2, tab: tabPort(port2) };
};

test('the worker forwards only units of the node API', async () => {
  const { NODE_UNITS } = await loadLifecycle();
  const api = path.join(__dirname, '../application/api');
  const units = fs.readdirSync(api);
  for (const unit of NODE_UNITS) assert.ok(units.includes(unit), unit);
  assert.equal(NODE_UNITS.has('personal'), false);
  assert.equal(NODE_UNITS.has('hosting'), false);
});

test('worker calls stay local at start, in use and after close', async (t) => {
  const { composeServices } = await loadLifecycle();
  const { node, router, tab } = await limitedRouter(t);
  const secret = { chat: 'group:closed:a', body: { content: 'secret' } };
  const starting = await tab.call('chat/send', secret);
  assert.equal(starting.error.code, 503);
  const sent = [];
  const services = await composeServices({
    storage: {},
    proxy: router,
    report: assert.fail,
    transfer: () => null,
    compose: async ({ host }) => {
      host.register('chat', { send: async (args) => sent.push(args) });
      return {};
    },
  });
  assert.equal((await tab.call('chat/send', secret)).result, 1);
  assert.equal((await tab.call('chat/other', secret)).error.code, 503);
  assert.equal((await tab.call('personal/put', secret)).error.code, 503);
  await tab.call('presence/list', {});
  assert.equal(node.relayed.length, 1);
  assert.match(node.relayed[0], /presence\/list/);
  await services.close();
  assert.equal(node.closed, 1);
  const locked = await tab.call('chat/send', secret);
  assert.equal(locked.error.code, 503);
  const draft = await tab.call('personal/mutate', secret);
  assert.equal(draft.error.code, 503);
  assert.equal(node.relayed.length, 1);
  assert.deepEqual(sent, [secret]);
});

test('an upload for the worker never goes to the node', async (t) => {
  const { chunkEncode } = require('metacom/lib/chunks-node.js');
  const { node, port, tab } = await limitedRouter(t);
  const stream = 'upload-1';
  tab.post({ type: 'stream', id: stream, name: 'photo.jpg', size: 3 });
  const args = { stream, size: 3 };
  const options = { streams: [stream] };
  const reply = await tab.call('protectedfiles/hold', args, options);
  assert.equal(reply.error.code, 503);
  port.postMessage(chunkEncode(stream, new Uint8Array([1, 2, 3])));
  tab.post({ type: 'stream', id: stream, status: 'end' });
  await settle(10);
  assert.deepEqual(node.relayed, []);
  const ended = tab.packets.find((packet) => packet.id === stream);
  assert.equal(ended.error.code, 503);
  const unnamed = 'upload-2';
  tab.post({ type: 'stream', id: unnamed, name: 'draft.txt', size: 3 });
  port.postMessage(chunkEncode(unnamed, new Uint8Array([4, 5, 6])));
  await tab.call('presence/list', {});
  assert.equal(node.relayed.length, 1);
  assert.match(node.relayed[0], /presence\/list/);
});
