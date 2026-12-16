'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const STATIC = '../application/static/';

const bridge = (client, transfer, units, offered) => {
  client.on('peertransfer/request', async ({ request, method, args }) => {
    let stream;
    let sent;
    const parts = [];
    const context = {
      client,
      createStream(name, size, id) {
        stream = id;
        sent = Promise.withResolvers();
        return {
          write: (chunk) => Boolean(parts.push(chunk)),
          end: sent.resolve,
          terminate: sent.resolve,
        };
      },
      getStream: () => ({
        size: offered.size,
        async *[Symbol.asyncIterator]() {
          await sent.promise;
          yield* parts;
        },
        terminate: async () => sent.resolve(),
      }),
    };
    const result =
      method === 'open'
        ? transfer.offer(client, offered, { authorize: async () => true })
        : await units.peerbinary[method](args, context);
    await units.peertransfer.reply({ request, result, stream }, context);
  });
};

const setup = async (t) => {
  const { open } = await import(`${STATIC}globalstorage.js`);
  const { createPeerTransfer } = await import(`${STATIC}peer-transfer.js`);
  const pieces = await import(`${STATIC}video-pieces.js`);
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
  const bytes = new TextEncoder().encode('video-piece'.repeat(1000));
  const draft = await storage.binary.open({
    namespace: 'source',
    size: bytes.length,
  });
  await draft.write(bytes, 0);
  const offered = await draft.seal();
  await draft.close();
  const client = new EventEmitter();
  bridge(client, transfer, units, offered);
  const manifest = { hashes: [offered.digest], size: offered.size };
  const spec = pieces.pieceReference(manifest, 0);
  const download = (destination) =>
    transfer.download({
      client,
      device: 'd'.repeat(36),
      resource: { kind: 'video', index: 0 },
      authorize: async () => true,
      destination,
      retainPartial: false,
    });
  return { storage, pieces, offered, spec, download };
};

test('a video piece downloads into its manifest reference', async (t) => {
  const { storage, pieces, offered, spec, download } = await setup(t);
  const destination = pieces.pieceDestination('pieces', spec);
  const result = await download(destination);
  assert.equal(result.hash, 'sha256');
  assert.equal(result.digest, offered.digest);
  assert.equal(await storage.binary.has(result), true);
});

test('a remote piece must carry the manifest hash', async (t) => {
  const { pieces, offered, spec } = await setup(t);
  const destination = pieces.pieceDestination('pieces', spec);
  const remote = { digest: offered.digest, size: offered.size };
  assert.throws(() => destination(remote), /does not match/);
  assert.throws(() => destination({ ...remote, hash: 'tree' }), /not match/);
  assert.deepEqual(destination({ ...remote, hash: 'sha256' }), {
    namespace: 'pieces',
    ...spec,
  });
});
