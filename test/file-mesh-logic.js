'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const STATIC = '../application/static/';
const OWNER = 'a'.repeat(64);
const PEER = 'b'.repeat(64);
const OTHER = 'c'.repeat(64);
const ACCOUNT = 'd'.repeat(64);
const LINKED = [{ deviceId: PEER, userId: ACCOUNT }];
const SCOPE = `personal:${OWNER}`;
const OPERATION = `${'E'.repeat(21)}A`;
const LATER = `${'F'.repeat(21)}A`;
const BLOB = 'e'.repeat(64);
const ENTRY = { operation: OPERATION, blob: BLOB };
const routeOf = (chat, operation = OPERATION) => ({
  chat,
  operation,
  blob: BLOB,
});

const setup = async (t, options = {}) => {
  const { scope = SCOPE, texts = ['one', 'two'], shared = 1 } = options;
  const { open } = await import(`${STATIC}globalstorage.js`);
  const { createFileLinks } = await import(`${STATIC}protected-file-links.js`);
  const { createPeerTransfer } = await import(`${STATIC}peer-transfer.js`);
  const { blobIdOf } = await import(`${STATIC}file-manifest.js`);
  const bytes = texts.map((text) => new TextEncoder().encode(text));
  const ids = await Promise.all(bytes.map(blobIdOf));
  const stored = new Map(ids.map((id, index) => [id, bytes[index]]));
  const storage = await open({ memory: true });
  t.after(() => storage.close());
  const units = {};
  const proxy = {
    register: (name, methods) => {
      units[name] = { ...units[name], ...methods };
      return () => {};
    },
  };
  const transfer = createPeerTransfer(storage, proxy);
  const client = new EventEmitter();
  const present = new Set(ids.slice(0, shared));
  const { onHas = async () => {}, refused = new Set() } = options;
  let allowed = true;
  const asked = [];
  const files = createFileLinks({
    proxy,
    storage,
    transfer,
    authorize: async (link) => {
      asked.push(link);
      const { device, userId, scope: name, operation, blob } = link;
      const isPeer = device === PEER && userId === ACCOUNT;
      const isNamed = name === scope && blob === BLOB;
      return allowed && isPeer && isNamed && !refused.has(operation);
    },
    blobs: {
      has: async (route, id) => {
        await onHas();
        return route.chat === scope && present.has(id);
      },
      read: async (route, id) =>
        route.chat === scope && present.has(id) ? stored.get(id) : null,
      isPending: async () => false,
    },
  });
  files.setReachable(LINKED, client);
  return {
    asked,
    api: units.peerfiles,
    transfer,
    units,
    files,
    client,
    ids,
    stored,
    deny: () => {
      allowed = false;
    },
  };
};

const answerRequests = (client, api, units, rewrite = (args) => args) => {
  const methods = [];
  client.on('peertransfer/request', (frame) => {
    async function receive() {
      const { request, device, method } = frame;
      const args = rewrite(frame.args, method);
      methods.push(method);
      let stream;
      let complete;
      const parts = [];
      const context = {
        client,
        createStream(name, size, id) {
          stream = id;
          complete = Promise.withResolvers();
          return {
            write: (bytes) => Boolean(parts.push(bytes)),
            end: complete.resolve,
            terminate: complete.resolve,
          };
        },
        getStream: () => ({
          async *[Symbol.asyncIterator]() {
            await complete.promise;
            yield* parts;
          },
          terminate: async () => complete.resolve(),
        }),
      };
      const result =
        method === 'open'
          ? await api.openTransfer({ ...args, device }, context)
          : await units.peerbinary[method](args, context);
      if (result instanceof Error) {
        await units.peertransfer.reply({ request, error: result }, context);
      } else {
        await units.peertransfer.reply({ request, result, stream }, context);
      }
      assert.ok(parts.every((part) => part.length <= 64 * 1024));
    }
    receive().catch((error) => assert.fail(error));
  });
  return methods;
};

test('peer inventory requires a verified link and entry', async (t) => {
  const { api, client, ids, deny } = await setup(t);
  const own = { device: PEER, scope: SCOPE, ...ENTRY, ids };
  assert.deepEqual(await api.serveHave(own, { client }), { ids: [ids[0]] });
  for (const request of [
    { ...own, device: OTHER },
    { ...own, scope: `personal:${OTHER}` },
    { ...own, ids: [ids[0], ids[0]] },
    { ...own, operation: undefined },
    { ...own, blob: undefined },
    { ...own, blob: ids[0] },
  ]) {
    assert.deepEqual(await api.serveHave(request, { client }), { ids: [] });
  }
  deny();
  assert.deepEqual(await api.serveHave(own, { client }), { ids: [] });
});

test('a group inventory is refused when rights end meanwhile', async (t) => {
  const scope = `chat:closed:${'A'.repeat(22)}`;
  let revoke = () => {};
  const onHas = async () => revoke();
  const { api, client, ids, deny } = await setup(t, { scope, onHas });
  const own = { device: PEER, scope, ...ENTRY, ids };
  assert.deepEqual(await api.serveHave(own, { client }), { ids: [ids[0]] });
  revoke = deny;
  assert.deepEqual(await api.serveHave(own, { client }), { ids: [] });
});

test('inventory replies stay bound to their browser and peer', async (t) => {
  const { api, files, client, ids } = await setup(t);
  const seen = Promise.withResolvers();
  client.on('peerfiles/request', seen.resolve);
  const answer = files.peer.have(PEER, routeOf(SCOPE), ids.slice(0, 1));
  const asked = await seen.promise;
  assert.equal(asked.operation, OPERATION);
  assert.equal(asked.blob, BLOB);
  for (const [reply, context] of [
    [asked, { client: new EventEmitter() }],
    [{ ...asked, device: OTHER }, { client }],
    [{ ...asked, scope: `personal:${OTHER}` }, { client }],
    [{ ...asked, operation: LATER }, { client }],
    [{ ...asked, blob: ids[0] }, { client }],
    [{ ...asked, ids: ids.slice(1) }, { client }],
  ]) {
    assert.equal(await api.replyHave(reply, context), false);
  }
  assert.equal(await api.replyHave(asked, { client }), true);
  assert.deepEqual(await answer, ids.slice(0, 1));
});

test('pending work ends when the verified bridge is replaced', async (t) => {
  const { files, client, ids } = await setup(t);
  const seen = Promise.withResolvers();
  client.on('peertransfer/request', seen.resolve);
  const answer = files.peer.get(PEER, routeOf(SCOPE), ids[0]);
  await seen.promise;
  files.setReachable(LINKED, new EventEmitter());
  await assert.rejects(answer, { code: 'file/peer-gone' });
});

test('closed file links end pending work and forget the bridge', async (t) => {
  const { files, client, ids } = await setup(t);
  const seen = Promise.withResolvers();
  client.on('peerfiles/request', seen.resolve);
  const answer = files.peer.have(PEER, routeOf(SCOPE), ids.slice(0, 1));
  await seen.promise;
  files.close();
  await assert.rejects(answer, { code: 'file/peer-gone' });
  assert.deepEqual(files.devices(), []);
  await assert.rejects(files.peer.have(PEER, routeOf(SCOPE), ids), {
    code: 'file/peer-gone',
  });
});

test('peer grants recheck the resource and calling browser', async (t) => {
  const { api, units, files, client, ids, deny } = await setup(t);
  const input = { device: PEER, scope: SCOPE, ...ENTRY, id: ids[0] };
  const grant = await api.openTransfer(input, { client });
  assert.equal((await units.peerbinary.manifest(grant, { client })).size, 3);
  const stray = { client: new EventEmitter() };
  assert.equal((await units.peerbinary.manifest(grant, stray)).code, 403);
  deny();
  assert.equal((await units.peerbinary.manifest(grant, { client })).code, 403);
  files.setReachable([], client);
  assert.equal((await units.peerbinary.manifest(grant, { client })).code, 403);
});

test('closing the peer service refuses new calls and settles', async (t) => {
  const { api, units, transfer, client, ids } = await setup(t);
  const input = { device: PEER, scope: SCOPE, ...ENTRY, id: ids[0] };
  const grant = await api.openTransfer(input, { client });
  const closing = transfer.close({ grace: 10 });
  assert.equal(transfer.close(), closing);
  assert.equal((await units.peerbinary.manifest(grant, { client })).code, 503);
  assert.equal(await closing, undefined);
});

test('a cancel in the turn of the answer ends the request', async (t) => {
  const { createPeerTransfer } = await import(`${STATIC}peer-transfer.js`);
  const { open } = await import(`${STATIC}globalstorage.js`);
  const storage = await open({ memory: true });
  t.after(() => storage.close());
  const units = {};
  const proxy = {
    register: (name, methods) => {
      units[name] = { ...units[name], ...methods };
      return () => {};
    },
  };
  const transfer = createPeerTransfer(storage, proxy);
  t.after(() => transfer.close());
  const client = new EventEmitter();
  const abort = new AbortController();
  const cancelled = [];
  client.on('peertransfer/request', async ({ request }) => {
    const answer = { request, result: null };
    assert.equal(await units.peertransfer.reply(answer, { client }), true);
  });
  client.on('peertransfer/cancel', ({ request }) => cancelled.push(request));
  const options = { client, device: PEER, resource: {} };
  assert.equal(await transfer.download(options), null);
  client.removeAllListeners('peertransfer/request');
  client.on('peertransfer/request', ({ request }) => {
    units.peertransfer.reply({ request, result: null }, { client });
    abort.abort(new Error('Stopped by the viewer'));
  });
  const stopped = transfer.download({ ...options, signal: abort.signal });
  await assert.rejects(stopped, /Stopped by the viewer/);
  assert.equal(cancelled.length, 1);
});

const bridge = async (t, overrides = {}) => {
  const { createPeerTransferLink } = await import(
    `${STATIC}peer-transfer-link.js`
  );
  const worker = { active: true, ...overrides };
  const peer = { active: true };
  const state = { principal: { deviceId: PEER } };
  const link = createPeerTransferLink({
    peer,
    principal: () => state.principal,
    browser: () => worker,
  });
  t.after(() => link.close());
  const context = { signal: new AbortController().signal };
  return { link, worker, peer, state, api: link.methods, context };
};

test('one browser bridge cannot relay another link’s grant', async (t) => {
  const released = [];
  const call = async (unit, method, args) => {
    if (method === 'openTransfer') {
      assert.equal(args.device, PEER);
      return { token: PEER };
    }
    if (method === 'manifest') return { size: 3 };
    return released.push(args.token);
  };
  const a = await bridge(t, { call });
  const b = await bridge(t, { call });
  b.state.principal = { deviceId: OTHER };
  const input = { kind: 'protected', device: OTHER };
  const args = await a.api.open(input, a.context);
  assert.deepEqual(await a.api.manifest(args, a.context), { size: 3 });
  await assert.rejects(b.api.manifest(args, b.context), { code: 403 });
  a.link.close();
  assert.deepEqual(released, [PEER]);
  await assert.rejects(a.api.manifest(args, a.context), { code: 403 });
});

test('a change during open or manifest invalidates the result', async (t) => {
  for (const step of ['openTransfer', 'manifest']) {
    const { api, worker, state, context } = await bridge(t);
    const released = [];
    worker.call = async (unit, method, args) => {
      if (method === 'release') return released.push(args.token);
      if (method === step) state.principal = { deviceId: PEER };
      return { token: 'grant' };
    };
    const read = async () => {
      const args = await api.open({ kind: 'protected' }, context);
      return api.manifest(args, context);
    };
    await assert.rejects(read, /authorization changed/);
    if (step === 'openTransfer') assert.deepEqual(released, ['grant']);
  }
});

test('peer ciphertext uses the shared manifest and range routes', async (t) => {
  const scope = `direct:${OWNER}_${OTHER}`;
  const data = 'ciphertext'.repeat(500000);
  const { api, units, files, client, ids } = await setup(t, {
    scope,
    texts: [data, 'secret'],
  });
  const secret = { device: PEER, scope, ...ENTRY, id: ids[1] };
  assert.equal(await api.openTransfer(secret, { client }), null);
  const bare = { device: PEER, scope, id: ids[0] };
  assert.equal(await api.openTransfer(bare, { client }), null);
  const methods = answerRequests(client, api, units);
  const received = await files.peer.get(PEER, routeOf(scope), ids[0]);
  assert.equal(Buffer.from(received).toString(), data);
  assert.deepEqual(methods, ['open', 'manifest', 'readRanges', 'release']);
});

test('a range stream is relayed before its call answers', async (t) => {
  const { api, worker, context } = await bridge(t);
  const relayed = Promise.withResolvers();
  const received = [];
  const input = {
    id: 'input',
    size: 0,
    async *[Symbol.asyncIterator]() {
      this.size = 3;
      yield Uint8Array.of(1, 2);
      yield Uint8Array.of(3);
    },
    terminate: async () => {},
  };
  worker.createReadable = () => input;
  worker.call = async (unit, method, args, options) => {
    if (method === 'openTransfer') return { token: 'grant' };
    if (method === 'release') return true;
    assert.deepEqual([unit, method], ['peerbinary', 'readRanges']);
    assert.equal(args.streamId, input.id);
    assert.ok(options.signal instanceof AbortSignal);
    return relayed.promise;
  };
  const args = await api.open({ kind: 'protected' }, context);
  context.createStream = (name, size, id) => {
    assert.deepEqual([size, id], [3, 'out']);
    return Object.assign(new EventEmitter(), {
      write: (bytes) => Boolean(received.push(...bytes)),
      end: relayed.resolve,
      terminate: async () => {},
    });
  };
  await api.readRanges({ ...args, streamId: 'out' }, context);
  assert.deepEqual(received, [1, 2, 3]);
});

test('a peer offers only bytes that hash to the id', async (t) => {
  const { api, client, ids, stored } = await setup(t);
  stored.set(ids[0], new TextEncoder().encode('swapped'));
  const input = { device: PEER, scope: SCOPE, ...ENTRY, id: ids[0] };
  assert.equal(await api.openTransfer(input, { client }), null);
});

test('bytes a peer serves under another id are refused', async (t) => {
  const { api, units, files, client, ids } = await setup(t, { shared: 2 });
  const swap = (args, method) =>
    method === 'open' ? { ...args, id: ids[1] } : args;
  const methods = answerRequests(client, api, units, swap);
  await assert.rejects(files.peer.get(PEER, routeOf(SCOPE), ids[0]), {
    code: 'file/blob-id',
  });
  assert.equal(methods[0], 'open');
});

test('range calls use sealed streams and keep worker ids local', async (t) => {
  const { link, worker, peer } = await bridge(t);
  const replies = [];
  const received = [];
  worker.createStream = () =>
    Object.assign(new EventEmitter(), {
      id: 'local',
      write: (part) => Boolean(received.push(...part)),
      end: () => {},
      terminate: async () => {},
    });
  worker.call = async (unit, method, args) => {
    assert.deepEqual([unit, method], ['peertransfer', 'reply']);
    replies.push(args);
    return true;
  };
  peer.createReadable = (options) => {
    assert.deepEqual(options, { peerId: PEER, protect: true });
    return {
      id: 'remote',
      size: 1,
      async *[Symbol.asyncIterator]() {
        yield Uint8Array.of(1);
      },
      terminate: async () => {},
    };
  };
  peer.call = async (unit, method, args, options) => {
    assert.deepEqual([unit, method], ['peertransfer', 'readRanges']);
    assert.deepEqual(args, { streamId: 'remote', token: 'grant' });
    assert.equal(options.peerId, PEER);
    assert.equal(options.timeout, 20000);
  };
  const args = { streamId: 'worker', token: 'grant' };
  const frame = { device: PEER, request: 'in', method: 'readRanges', args };
  await link.request(frame);
  assert.deepEqual(received, [1]);
  const reply = { request: 'in', stream: 'local' };
  assert.deepEqual(replies, [reply]);
  worker.createStream = () =>
    Object.assign(new EventEmitter(), {
      id: 'local',
      write: () => {
        throw new Error('Reader closed');
      },
      terminate: async () => {},
    });
  await link.request(frame);
  assert.deepEqual(replies, [reply, reply]);
});

test('cancelling one worker request leaves the others active', async (t) => {
  const { link, worker, peer } = await bridge(t);
  const signals = [];
  const replies = [];
  peer.call = (unit, name, args, { signal }) =>
    new Promise((resolve, reject) => {
      signals.push(signal);
      signal.addEventListener('abort', () => reject(signal.reason));
    });
  worker.call = async (unit, name, data) => replies.push(data);
  const frame = { device: PEER, method: 'manifest', args: {} };
  const ask = (request) => link.request({ ...frame, request });
  assert.equal(await link.request({ ...frame, device: OTHER }), false);
  assert.equal(await link.request({ ...frame, method: 'reply' }), false);
  assert.equal(await link.request({ ...frame, method: ['open'] }), false);
  const work = Array.from({ length: 16 }, (_, i) => ask(String(i)));
  assert.equal(await ask('busy'), false);
  link.cancel({ request: '0' });
  await work[0];
  assert.equal(signals[0].aborted, true);
  assert.equal(signals[1].aborted, false);
  assert.equal(await ask('1'), false);
  assert.equal(replies[0].request, '0');
  assert.ok(replies[0].error);
  link.close();
  await Promise.all(work);
  assert.ok(signals.every((signal) => signal.aborted));
});

test('a refused entry is neither listed nor given', async (t) => {
  const scope = `chat:closed:${'A'.repeat(22)}`;
  const refused = new Set();
  const { api, client, ids, asked } = await setup(t, {
    scope,
    shared: 2,
    refused,
  });
  const early = { device: PEER, scope, ...ENTRY, ids };
  const late = { ...early, operation: LATER };
  assert.deepEqual(await api.serveHave(early, { client }), { ids });
  refused.add(OPERATION);
  assert.deepEqual(await api.serveHave(early, { client }), { ids: [] });
  assert.deepEqual(await api.serveHave(late, { client }), { ids });
  for (const id of ids) {
    const input = { device: PEER, scope, ...ENTRY, id };
    assert.equal(await api.openTransfer(input, { client }), null);
    const later = await api.openTransfer(
      { ...input, operation: LATER },
      {
        client,
      },
    );
    assert.ok(later);
  }
  const named = asked.filter(({ operation }) => operation === OPERATION);
  assert.ok(named.length > 0);
  assert.ok(named.every(({ userId }) => userId === ACCOUNT));
  assert.ok(asked.every(({ blob }) => blob === BLOB));
});

test('a device without a verified account is not reachable', async (t) => {
  const { api, files, client, ids } = await setup(t);
  files.setReachable([{ deviceId: PEER }, { userId: ACCOUNT }], client);
  assert.deepEqual(files.devices(), []);
  const own = { device: PEER, scope: SCOPE, ...ENTRY, ids };
  assert.deepEqual(await api.serveHave(own, { client }), { ids: [] });
});

test('cancelling a pending open leaves no live grant', async (t) => {
  const controller = new AbortController();
  const onHas = () => controller.abort(new Error('cancelled'));
  const { api, client, ids } = await setup(t, { onHas });
  const args = { device: PEER, scope: SCOPE, ...ENTRY, id: ids[0] };
  const context = { client, signal: controller.signal };
  await assert.rejects(api.openTransfer(args, context), /cancelled/);
});

test('a cancelled inventory stops at the current blob', async (t) => {
  const controller = new AbortController();
  let checks = 0;
  const onHas = () => {
    checks++;
    controller.abort(new Error('cancelled'));
  };
  const { api, client, ids } = await setup(t, { onHas });
  const args = { device: PEER, scope: SCOPE, ...ENTRY, ids };
  const context = { client, signal: controller.signal };
  await assert.rejects(api.serveHave(args, context), /cancelled/);
  assert.equal(checks, 1);
});
