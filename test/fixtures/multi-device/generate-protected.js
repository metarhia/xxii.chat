'use strict';

const fs = require('node:fs');
const path = require('node:path');
const build = require('./protected-build.js');

const INTERACTIVE = [
  'read-direct',
  'read-personal',
  'receive-call',
  'relay',
  'send-message',
  'store-ciphertext',
  'write-personal',
];

const write = (name, data) => {
  const file = path.join(__dirname, name);
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
};

const historyOf = async (user) => {
  const records = [];
  const status = await user.store.status();
  const ids = await user.store.historyTo(status.head);
  for (const text of ids) records.push(text);
  return records;
};

const worldOf = async (lib) => {
  const alice = await build.createUser(lib, 'fixture');
  await alice.admit('b', INTERACTIVE);
  await alice.admit('s', ['store-ciphertext'], 'none', 'server');
  return alice;
};

const envelopeFixture = async (lib) => {
  const { canonical, suite, hpke, operation } = lib;
  const alice = await worldOf(lib);
  const state = await alice.state();
  const a = alice.devices.a;
  const b = alice.devices.b;
  const scope = lib.scopes.personalScope(alice.userId);
  const key = await build.seedOf(lib, 'envelope-content-key');
  const keyId = await build.idOf(lib, 'envelope-key-id');
  const body = {
    v: 1,
    scope,
    owner: alice.userId,
    userId: alice.userId,
    deviceId: a.deviceId,
    membershipHead: state.head,
    recipient: b.deviceId,
    recipientUser: alice.userId,
    recipientHead: state.head,
    admission: state.devices.get(b.deviceId).admission,
    epoch: 0,
    basis: 0,
    keyId,
  };
  const info = canonical.concat(
    canonical.prefix('envelope-info'),
    canonical.canonical(body),
  );
  const seed = await build.seedOf(lib, 'envelope-ephemeral');
  const ids = { aeadId: hpke.AEAD_ID, keyLength: 32 };
  const setup = await hpke.setupBaseSForTest(b.keys.encPublic, info, seed, ids);
  const ct = await hpke.seal(setup.context, new Uint8Array(0), key);
  const full = {
    ...body,
    enc: canonical.b64u(setup.enc),
    ct: canonical.b64u(ct),
  };
  const sig = await operation.signOperation(
    a.keys.signPrivate,
    full,
    'envelope',
  );
  const envelope = canonical.canonicalText({ ...full, sig });
  const keyring = lib.keyring.createKeyring();
  await lib.envelopes.acceptEnvelope({
    text: envelope,
    local: build.localOf(alice, 'b'),
    resolve: build.resolverOf(alice),
    keyring,
  });
  const stored = keyring.material(keyring.latest(scope, alice.userId));
  if (canonical.hex(stored) !== canonical.hex(key)) throw new Error('key');
  const edit = (change) => {
    const record = JSON.parse(envelope);
    change(record);
    return canonical.canonicalText(record);
  };
  const negatives = [
    {
      name: 'tampered ciphertext',
      text: edit((r) => (r.ct = r.ct.slice(0, -2) + 'AA')),
      local: 'b',
      code: 'envelope/signature',
    },
    {
      name: 'another epoch',
      text: edit((r) => (r.epoch = 1)),
      local: 'b',
      code: 'envelope/signature',
    },
    {
      name: 'another scope',
      text: edit((r) => (r.scope = 'personal:' + '0'.repeat(64))),
      local: 'b',
      code: 'envelope/relation',
    },
    {
      name: 'another recipient device',
      text: envelope,
      local: 'a',
      code: 'envelope/recipient',
    },
    {
      name: 'extra field',
      text: edit((r) => (r.extra = 1)),
      local: 'b',
      code: 'envelope/fields',
    },
  ];
  return {
    note: 'Test keys only. Seeds are SHA-256 of xxii-md-v1/test-seed/<label>.',
    suite: suite.SUITE,
    userId: alice.userId,
    genesis: alice.genesis.text,
    events: await historyOf(alice),
    devices: {
      a: a.deviceId,
      b: b.deviceId,
      s: alice.devices.s.deviceId,
    },
    recipientEncSeed: canonical.hex(await build.seedOf(lib, 'fixture-b-enc')),
    scope,
    owner: alice.userId,
    epoch: 0,
    keyId,
    key: canonical.hex(key),
    ephemeralSeed: canonical.hex(seed),
    info: canonical.hex(info),
    enc: full.enc,
    ct: full.ct,
    envelope,
    negatives,
  };
};

const operationFixture = async (lib) => {
  const { canonical, suite, operations } = lib;
  const alice = await worldOf(lib);
  const state = await alice.state();
  const a = alice.devices.a;
  const scope = lib.scopes.personalScope(alice.userId);
  const key = await build.seedOf(lib, 'operation-content-key');
  const keyId = await build.idOf(lib, 'operation-key-id');
  const keyring = lib.keyring.createKeyring();
  const ref = {
    scope,
    owner: alice.userId,
    epoch: 0,
    keyId,
    key,
    basis: 0,
  };
  await keyring.add(ref);
  const salt = (await build.seedOf(lib, 'operation-salt')).slice(0, 16);
  const opId = await build.idOf(lib, 'operation-id');
  const dep = await build.idOf(lib, 'operation-dep');
  const plaintext = canonical.utf8('{"id":"m1","entity":"Message"}');
  const sealed = await operations.sealOperation({
    keyring,
    scope,
    state,
    deviceId: a.deviceId,
    signPrivate: a.keys.signPrivate,
    type: 'delta',
    plaintext,
    ctr: 1,
    deps: [dep],
    opId,
    salt,
  });
  const derived = await operations.deriveOperation(key, sealed.header);
  const okm = canonical.concat(derived.key, derived.nonce);
  const resolve = build.resolverOf(alice);
  const local = { userId: alice.userId, deviceId: alice.devices.b.deviceId };
  const opened = await operations.openOperation({
    text: sealed.text,
    resolve,
    keyring,
    local,
    validate: () => true,
  });
  if (!opened.ok) throw new Error(opened.code);
  const edit = (change) => {
    const record = JSON.parse(sealed.text);
    change(record);
    return canonical.canonicalText(record);
  };
  const other = lib.scopes.personalScope('0'.repeat(64));
  const negatives = [
    {
      name: 'tampered ciphertext',
      text: edit((r) => (r.ct = r.ct.slice(0, -2) + 'AA')),
      code: 'op/signature',
    },
    {
      name: 'another scope of the same user',
      text: edit(
        (r) => (r.scope = 'direct:' + alice.userId + '_' + 'f'.repeat(64)),
      ),
      code: 'op/signature',
    },
    {
      name: 'another user',
      text: edit((r) => (r.scope = other)),
      code: 'op/scope',
    },
    {
      name: 'another epoch',
      text: edit((r) => (r.keyEpoch = 1)),
      code: 'op/signature',
    },
    {
      name: 'another operation id',
      text: edit((r) => (r.opId = 'A'.repeat(22))),
      code: 'op/signature',
    },
    {
      name: 'unknown member',
      text: edit((r) => (r.deviceId = 'a'.repeat(64))),
      code: 'op/not-member',
    },
    {
      name: 'extra field',
      text: edit((r) => (r.extra = 1)),
      code: 'op/parse',
    },
  ];
  return {
    note: 'Test keys only. Seeds are SHA-256 of xxii-md-v1/test-seed/<label>.',
    suite: suite.SUITE,
    userId: alice.userId,
    genesis: alice.genesis.text,
    events: await historyOf(alice),
    devices: { a: a.deviceId, b: alice.devices.b.deviceId },
    scope,
    keyId,
    epoch: 0,
    key: canonical.hex(key),
    salt: canonical.b64u(salt),
    plaintext: canonical.hex(plaintext),
    header: sealed.header,
    headerHash: canonical.hex(derived.hash),
    okm: canonical.hex(okm),
    aesKey: canonical.hex(derived.key),
    nonce: canonical.hex(derived.nonce),
    operation: sealed.text,
    negatives,
  };
};

const generate = async () => {
  const lib = await build.load();
  await build.addRecovery(lib);
  const envelope = await envelopeFixture(lib);
  return { envelope, operation: await operationFixture(lib) };
};

const main = async () => {
  const fixtures = await generate();
  write('envelope.json', fixtures.envelope);
  write('operation.json', fixtures.operation);
};

if (require.main === module) main();

module.exports = { generate };
