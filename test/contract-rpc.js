'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Metacom, Server } = require('metacom');
const {
  open,
  Permissions,
  registerStorage,
  SmartContract,
  generateKeys,
} = require('globalstorage');
const { defer } = require('./harness.js');

test('Metacom returns authorized contract evidence', async (t) => {
  const schema = {
    entities: {
      Item: { fields: {}, scope: 'room' },
      Secret: { fields: {}, sync: 'local' },
    },
  };
  const signer = Object.assign({ keyId: 'node' }, await generateKeys('sign'));
  let time = Date.now() - 600000;
  const now = () => time;
  const host = await open({
    memory: true,
    schema,
    signer,
    periods: { node: 'operator' },
    now,
    elapsed: now,
  });
  defer(t, () => host.close());
  await host.periods.advance();
  const peer = await open({ memory: true, schema });
  defer(t, () => peer.close());
  const permissions = new Permissions();
  const rules = [{ read: true, write: true }];
  const key = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  const target = await host.insert({ count: 2 }, { entity: 'Item' });
  const source = await host.insert({ increment: 3 }, { entity: 'Item' });
  const local = await host.insert({ increment: 42 }, { entity: 'Secret' });
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  let runs = 0;
  const increment = async (reader, input, context) => {
    runs++;
    const item = await reader.get(context.target);
    if (input.pause) {
      started.resolve();
      await release.promise;
    }
    const other = await reader.get(input.source);
    return { count: item.count + other.increment };
  };
  const contract = await SmartContract.save(host, increment, {
    name: 'increment',
    version: 1,
  });
  const issuer = { publicKey: signer.publicKey };
  const noop = () => {};
  const logger = {
    log: noop,
    info: noop,
    warn: noop,
    error: noop,
    debug: noop,
  };
  const server = new Server(
    { console: logger },
    {
      host: '127.0.0.1',
      port: 0,
      protocol: 'http',
      timeouts: { bind: 100 },
      generateId: randomUUID,
    },
  );
  await server.listen();
  defer(t, () => server.close());
  const secret = randomUUID();
  let session;
  const revoke = new AbortController();
  server.register('contractSession', {
    open({ proof }, { client }) {
      if (proof !== secret) {
        return Object.assign(new Error('Access denied'), { code: 403 });
      }
      session = client;
      return {
        token: permissions.grant(rules, {
          client,
          cipher: key,
          signal: revoke.signal,
        }),
      };
    },
  });
  const service = registerStorage(server, host, {
    permissions,
    methods: {
      release: 'public',
      boundary: 'public',
      confirmed: 'public',
      exportPage: 'public',
      importPage: 'public',
      invokeContract: 'public',
      contractEvidence: 'public',
    },
    authorizeContract(request, context) {
      return (
        context.client === session &&
        request.contract === contract &&
        request.target === target &&
        request.scope === 'room'
      );
    },
  });
  defer(t, () => service.close());
  const connection = await Metacom.connect(
    `ws://127.0.0.1:${server.httpServer.address().port}/`,
  );
  defer(t, () => connection.close());
  defer(t, release.resolve);
  await connection.load('contractSession', 'globalstorage');
  const grant = await connection.api.contractSession.open({ proof: secret });
  await peer.sync.attach(connection, {
    ...grant,
    mode: 'manual',
    access: Permissions.local(rules),
    peer: 'operator',
    key,
  });
  await peer.sync.sync();
  await assert.rejects(SmartContract.load(peer, contract), {
    code: 'EUNTRUSTED',
  });
  assert.equal(runs, 0);
  const input = { source, comment: 'private invocation input' };
  const request = {
    contract,
    target,
    expected: (await peer.metadata(target)).revision,
    input,
  };
  await assert.rejects(
    peer.sync.invokeContract({ ...request, target: source }),
    { code: 403 },
  );
  await assert.rejects(
    peer.sync.invokeContract({ ...request, source: 'arbitrary source' }),
    { code: 400 },
  );
  const reference = await peer.sync.invokeContract(request);
  assert.equal(reference.target, target);
  assert.equal(reference.contract, contract);
  assert.equal(runs, 1);
  await assert.rejects(peer.sync.invokeContract(request), { code: 409 });
  await peer.sync.sync();
  assert.deepEqual(await peer.get(target), { count: 5 });
  assert.equal((await peer.metadata(target)).revision, reference.revision);
  assert.equal(runs, 1);
  const { entry, blinding, ...query } = reference;
  assert.match(blinding, /^[0-9a-f]{32}$/);
  assert.deepEqual(await peer.sync.contractEvidence(query), { pending: true });
  time += 600000;
  defer(t, () => host.close());
  await host.periods.advance();
  const receipt = await peer.sync.contractEvidence(query);
  assert.equal(receipt.entry.hash, entry.hash);
  assert.equal(receipt.entry.seq, entry.seq);
  assert.ok(
    await SmartContract.verifyEvidence(
      receipt,
      reference,
      issuer,
      await peer.get(target),
    ),
  );
  assert.equal(
    await SmartContract.verifyEvidence(receipt, reference, issuer, {
      count: 6,
    }),
    false,
  );
  assert.equal(
    await SmartContract.verifyEvidence(
      receipt,
      { ...reference, target: source },
      issuer,
    ),
    false,
  );
  const observed = new Map(receipt.entry.content.observed);
  assert.equal(observed.get(target), request.expected);
  assert.equal(observed.get(source), (await peer.metadata(source)).revision);
  const wire = JSON.stringify(receipt);
  assert.ok(!wire.includes(local));
  assert.ok(!wire.includes(input.comment));
  assert.ok(!wire.includes('increment'));
  await assert.rejects(
    peer.sync.invokeContract({ contract, target, input: { source: local } }),
    { code: 403 },
  );
  assert.deepEqual(await host.get(target), { count: 5 });
  const pending = peer.sync.invokeContract({
    contract,
    target,
    input: { source, pause: true },
  });
  await started.promise;
  revoke.abort();
  release.resolve();
  await assert.rejects(pending);
  assert.deepEqual(await host.get(target), { count: 5 });
});
