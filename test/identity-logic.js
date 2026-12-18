'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const fixture = require('./fixtures/multi-device/ids.json');
const negatives = require('./fixtures/multi-device/identity-negative.json');

const loadRecords = () => import('../application/static/identity-records.js');
const loadIds = () => import('../application/static/ids.js');
const loadSuite = () => import('../application/static/suite.js');
const loadCanonical = () => import('../application/static/canonical.js');

const bytes = (text) => Uint8Array.from(Buffer.from(text, 'hex'));

const errorOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code;
  }
  return '';
};

const keysFrom = async (item) => {
  const suite = await loadSuite();
  const sign = suite.seedToPkcs8('ed25519', bytes(item.signSeed));
  const enc = suite.seedToPkcs8('x25519', bytes(item.encSeed));
  return {
    signPrivate: await suite.importPrivate('ed25519', sign),
    signPublic: await suite.publicOf('ed25519', sign),
    encPrivate: await suite.importPrivate('x25519', enc),
    encPublic: await suite.publicOf('x25519', enc),
  };
};

test('fixture seeds derive the recorded public keys', async () => {
  const { hex } = await loadCanonical();
  for (const name in fixture.keys) {
    const item = fixture.keys[name];
    assert.equal(item.testOnly, true);
    const keys = await keysFrom(item);
    assert.equal(hex(keys.signPublic), item.signPublic);
    assert.equal(hex(keys.encPublic), item.encPublic);
  }
});

test('device descriptor is rebuilt byte for byte and verifies', async () => {
  const records = await loadRecords();
  const { canonicalText } = await loadCanonical();
  const keys = await keysFrom(fixture.keys.deviceA);
  const body = await records.describeDevice({
    signPublic: keys.signPublic,
    encPublic: keys.encPublic,
    name: 'Laptop',
    kind: 'desktop',
  });
  const record = await records.signDescriptor(body, keys.signPrivate);
  assert.equal(canonicalText(record), fixture.deviceA.descriptor);
  const read = await records.readDescriptor(fixture.deviceA.descriptor);
  assert.equal(read.deviceId, fixture.deviceA.deviceId);
  assert.equal(read.body.name, 'Laptop');
  const again = await records.readDescriptor(record);
  assert.deepEqual(again.record, read.record);
  const phone = await records.readDescriptor(fixture.deviceB.descriptor);
  assert.equal(phone.body.kind, 'mobile');
});

test('genesis is rebuilt byte for byte with a stable userId', async () => {
  const records = await loadRecords();
  const keys = await keysFrom(fixture.keys.deviceA);
  const recovery = await keysFrom(fixture.keys.recovery);
  const device = await records.describeDevice({
    signPublic: keys.signPublic,
    encPublic: keys.encPublic,
    name: 'Laptop',
    kind: 'desktop',
  });
  const source = JSON.parse(fixture.genesis.text);
  const { unb64u } = await loadCanonical();
  const created = await records.createGenesis({
    device,
    signPrivate: keys.signPrivate,
    recovery: { sign: recovery.signPublic, enc: recovery.encPublic },
    created: source.created,
    nonce: unb64u(source.nonce, 16),
  });
  assert.equal(created.text, fixture.genesis.text);
  assert.equal(created.userId, fixture.genesis.userId);
  const alternative = fixture.genesisAlternativeEncoding;
  const strict = await errorOf(records.readGenesis(alternative.text));
  assert.equal(strict, alternative.error);
  const parsed = await records.readGenesis(JSON.parse(alternative.text));
  assert.equal(parsed.userId, alternative.userId);
});

test('genesis starts a one-device user with admin authority', async () => {
  const records = await loadRecords();
  const { ids } = { ids: await loadIds() };
  const read = await records.readGenesis(fixture.genesis.text);
  const { state, userId } = read;
  assert.equal(ids.isUserId(userId), true);
  assert.equal(state.userId, userId);
  assert.equal(state.head, userId);
  assert.equal(state.gen, 0);
  assert.equal(state.seq, 0);
  assert.equal(state.epoch, 0);
  assert.equal(state.admin, fixture.deviceA.deviceId);
  assert.equal(state.devices.size, 1);
  const entry = state.devices.get(fixture.deviceA.deviceId);
  assert.deepEqual(entry.perms, records.INTERACTIVE_PERMS);
  assert.equal(state.recovery.serial, 0);
  assert.equal(state.revoked.size, 0);
  const plain = await records.readGenesis(fixture.genesisWithoutRecovery.text);
  assert.equal(plain.state.recovery, null);
  assert.equal(plain.state.admin, fixture.deviceB.deviceId);
  assert.notEqual(plain.userId, userId);
  assert.equal(plain.userId, fixture.genesisWithoutRecovery.userId);
});

test('userId depends on every genesis field', async () => {
  const ids = await loadIds();
  const records = await loadRecords();
  const base = (await records.readGenesis(fixture.genesis.text)).body;
  const same = await ids.userIdOf(base);
  assert.equal(same, fixture.genesis.userId);
  const created = await ids.userIdOf({ ...base, created: base.created + 1 });
  const nonce = await ids.userIdOf({
    ...base,
    nonce: base.device.sign.slice(0, 22),
  });
  assert.notEqual(created, same);
  assert.notEqual(nonce, same);
});

test('negative fixtures fail closed with the recorded reason', async () => {
  const records = await loadRecords();
  assert.ok(negatives.length > 40);
  for (const item of negatives) {
    const read =
      item.kind === 'genesis' ? records.readGenesis : records.readDescriptor;
    assert.equal(await errorOf(read(item.input)), item.error, item.name);
  }
});

test('oversize and non-text inputs are rejected', async () => {
  const records = await loadRecords();
  const big = new Uint8Array(5000);
  assert.equal(await errorOf(records.readGenesis(big)), 'canonical/oversize');
  assert.equal(
    await errorOf(records.readDescriptor(big)),
    'canonical/oversize',
  );
  assert.equal(await errorOf(records.readGenesis(5)), 'genesis/shape');
  assert.equal(await errorOf(records.readGenesis(null)), 'genesis/shape');
  const bytesInput = new TextEncoder().encode(fixture.genesis.text);
  assert.equal(
    (await records.readGenesis(bytesInput)).userId,
    fixture.genesis.userId,
  );
});

test('new devices create, sign and verify a genesis', async () => {
  const records = await loadRecords();
  const suite = await loadSuite();
  const signing = await suite.generateSigning(true);
  const agreement = await suite.generateAgreement(true);
  const device = await records.describeDevice({
    signPublic: signing.publicKey,
    encPublic: agreement.publicKey,
    name: 'Server',
    kind: 'server',
  });
  const first = await records.createGenesis({
    device,
    signPrivate: signing.privateKey,
  });
  const second = await records.createGenesis({
    device,
    signPrivate: signing.privateKey,
  });
  assert.notEqual(first.userId, second.userId);
  const read = await records.readGenesis(first.text);
  assert.equal(read.state.admin, device.deviceId);
  await records.proveEncPossession(agreement);
  const other = await suite.generateAgreement();
  const wrong = {
    privateKey: other.privateKey,
    publicKey: agreement.publicKey,
  };
  await assert.rejects(records.proveEncPossession(wrong));
});

test('X25519 possession challenge binds to the transcript', async () => {
  const records = await loadRecords();
  const suite = await loadSuite();
  const keys = await suite.generateAgreement();
  const binding = Uint8Array.of(1, 2, 3);
  const challenge = await records.challengeEnc(keys.publicKey, binding);
  const answer = await records.answerEnc(keys, binding, challenge);
  assert.deepEqual(answer, challenge.secret);
  const other = Uint8Array.of(1, 2, 4);
  await assert.rejects(records.answerEnc(keys, other, challenge));
});

test('a device is named by its browser and system only', async () => {
  const { deviceName } = await loadRecords();
  const agents = [
    [
      'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
      'Firefox on Linux',
    ],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
        '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
      'Edge on Windows',
    ],
    [
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 ' +
        '(KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      'Chrome on Android',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) ' +
        'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 ' +
        'Mobile/15E148 Safari/604.1',
      'Safari on iOS',
    ],
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ' +
        'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 ' +
        'Safari/605.1.15',
      'Safari on macOS',
    ],
    ['', 'Browser'],
  ];
  for (const [agent, name] of agents) assert.equal(deviceName(agent), name);
});

test('identifiers have strict shapes', async () => {
  const ids = await loadIds();
  const { hex } = await loadCanonical();
  const suite = await loadSuite();
  const user = fixture.genesis.userId;
  const device = fixture.deviceA.deviceId;
  assert.equal(ids.isId('user', user), true);
  assert.equal(ids.isId('device', device), true);
  assert.equal(ids.isId('event', device), true);
  for (const bad of [
    '',
    user.toUpperCase(),
    user.slice(1),
    `${user}0`,
    5,
    null,
  ]) {
    assert.equal(ids.isId('user', bad), false);
  }
  assert.equal(ids.isId('unknown', user), false);
  assert.equal(ids.isId('constructor', user), false);
  const random = ids.randomId();
  assert.equal(random.length, 22);
  for (const kind of [
    'session',
    'operation',
    'admission',
    'transfer',
    'invite',
  ]) {
    assert.equal(ids.isId(kind, random), true);
  }
  assert.equal(ids.isId('operation', random.slice(1)), false);
  assert.equal(ids.isId('operation', `${random.slice(0, 21)}B`), false);
  const low = `${'0'.repeat(63)}1`;
  const high = 'f'.repeat(64);
  const pair = ids.conversationIdOf(high, low);
  assert.equal(pair, `${low}_${high}`);
  assert.equal(ids.conversationIdOf(low, high), pair);
  assert.equal(ids.isConversationId(pair), true);
  assert.equal(ids.isConversationId(`${high}_${low}`), false);
  assert.equal(ids.isConversationId(`${low}_${low}`), false);
  assert.equal(ids.isConversationId('a_b'), false);
  assert.equal(ids.isConversationId(`${pair}_${low}`), false);
  assert.throws(() => ids.conversationIdOf(low, low), /conversation-same/);
  assert.throws(() => ids.conversationIdOf(low, 'x'), /id\/user/);
  assert.deepEqual(ids.peersOf(pair), { low, high });
  const rows = ids.fingerprintRows(user);
  assert.equal(rows.length, 4);
  assert.equal(rows.join(' ').replace(/ /g, ''), user);
  const key = bytes(fixture.keys.deviceA.signPublic);
  assert.equal(await ids.deviceIdOf(key), device);
  const material = new Uint8Array(33);
  material.set(key, 1);
  material[0] = 1;
  const expected = await suite.hash('device-id', material);
  assert.equal(hex(expected), device);
  await assert.rejects(ids.deviceIdOf(key.slice(1)), /key-length/);
});
