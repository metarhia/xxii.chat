'use strict';

const fs = require('node:fs');
const path = require('node:path');

const STATIC = '../../../application/static/';
const created = 1700000000000;

const write = (name, data) => {
  const file = path.join(__dirname, name);
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
};

const canonicalCases = {
  accept: [
    { value: { b: 1, a: [true, false, null, 'x'] } },
    { value: {} },
    { value: [] },
    { value: { name: 'say "hi" \\ \u0001\u001f' } },
    { value: { name: 'é中😀' } },
    { value: { max: 9007199254740991, zero: 0 } },
    { value: { deleted: '\u007f' } },
    { value: [[[[[[]]]]]] },
    { value: { aB3: { cD: [{ e: 1 }] } } },
  ],
  reject: [
    { text: '{ "a":1}', error: 'canonical/not-canonical' },
    { text: '{"a":1} ', error: 'canonical/not-canonical' },
    { text: '{"a":1,"a":2}', error: 'canonical/not-canonical' },
    { text: '{"b":1,"a":2}', error: 'canonical/not-canonical' },
    { text: '{"a":1.5}', error: 'canonical/number' },
    { text: '{"a":1.0}', error: 'canonical/not-canonical' },
    { text: '{"a":1e2}', error: 'canonical/not-canonical' },
    { text: '{"a":-1}', error: 'canonical/number' },
    { text: '{"a":-0}', error: 'canonical/number' },
    { text: '{"a":01}', error: 'canonical/syntax' },
    { text: '{"a":9007199254740992}', error: 'canonical/number' },
    { text: '{"a":1e999}', error: 'canonical/number' },
    { text: '{"a":"\\u00e9"}', error: 'canonical/not-canonical' },
    { text: '{"a":"\\n"}', error: 'canonical/not-canonical' },
    { text: '{"a":"\\/"}', error: 'canonical/not-canonical' },
    { text: '{"a":"\\u001F"}', error: 'canonical/not-canonical' },
    { text: '{"a":"\\ud800"}', error: 'canonical/surrogate' },
    { text: '{"a":"é"}', error: 'canonical/normalization' },
    { text: '{"A":1}', error: 'canonical/key' },
    { text: '{"a-b":1}', error: 'canonical/key' },
    { text: '{"__proto__":1}', error: 'canonical/key' },
    { text: `{"${'a'.repeat(33)}":1}`, error: 'canonical/key' },
    { text: '[[[[[[[]]]]]]]', error: 'canonical/depth' },
    { text: '﻿{}', error: 'canonical/syntax' },
    { text: '{} x', error: 'canonical/syntax' },
    { text: '', error: 'canonical/syntax' },
    { text: '{"a":undefined}', error: 'canonical/syntax' },
  ],
  base64url: [
    { text: '', length: 0, valid: true },
    { text: 'AA', length: 1, valid: true },
    { text: 'AAAA', length: 3, valid: true },
    { text: '-_8', length: 2, valid: true },
    { text: 'AB', valid: false },
    { text: 'AA==', valid: false },
    { text: 'A', valid: false },
    { text: 'AAAAA', valid: false },
    { text: 'A+8', valid: false },
    { text: 'A/8', valid: false },
    { text: 'AA', length: 2, valid: false },
    { text: 'AA ', valid: false },
  ],
};

const main = async () => {
  const canonical = await import(STATIC + 'canonical.js');
  const suite = await import(STATIC + 'suite.js');
  const records = await import(STATIC + 'identity-records.js');
  const { b64u, hex, utf8, concat, canonicalText } = canonical;

  const flip = (text) => {
    const bytes = canonical.unb64u(text, 64);
    bytes[0] ^= 1;
    return canonical.b64u(bytes);
  };

  const flip64 = (check) => (check[0] === '0' ? '1' : '0') + check.slice(1);

  const seedOf = async (label) =>
    suite.sha256(utf8('xxii-md-v1/test-seed/' + label));

  const keysOf = async (label) => {
    const signSeed = await seedOf(label + '-sign');
    const encSeed = await seedOf(label + '-enc');
    const signPkcs8 = suite.seedToPkcs8('ed25519', signSeed);
    const encPkcs8 = suite.seedToPkcs8('x25519', encSeed);
    return {
      signSeed,
      encSeed,
      signPrivate: await suite.importPrivate('ed25519', signPkcs8),
      signPublic: await suite.publicOf('ed25519', signPkcs8),
      encPublic: await suite.publicOf('x25519', encPkcs8),
    };
  };

  const a = await keysOf('device-a');
  const b = await keysOf('device-b');
  const recovery = await keysOf('recovery');
  const nonce = (await seedOf('genesis-nonce')).slice(0, 16);
  const nonceB = (await seedOf('genesis-nonce-b')).slice(0, 16);

  const bodyA = await records.describeDevice({
    signPublic: a.signPublic,
    encPublic: a.encPublic,
    name: 'Laptop',
    kind: 'desktop',
  });
  const descriptorA = await records.signDescriptor(bodyA, a.signPrivate);
  const bodyB = await records.describeDevice({
    signPublic: b.signPublic,
    encPublic: b.encPublic,
    name: 'Phone — тест',
    kind: 'mobile',
  });
  const descriptorB = await records.signDescriptor(bodyB, b.signPrivate);

  const genesis = await records.createGenesis({
    device: bodyA,
    signPrivate: a.signPrivate,
    recovery: { sign: recovery.signPublic, enc: recovery.encPublic },
    created,
    nonce,
  });
  const plain = await records.createGenesis({
    device: bodyB,
    signPrivate: b.signPrivate,
    created,
    nonce: nonceB,
  });

  const alternative = JSON.stringify(
    Object.fromEntries(Object.entries(genesis.record).reverse()),
    null,
    2,
  );

  const testKey = (keys) => ({
    testOnly: true,
    signSeed: hex(keys.signSeed),
    encSeed: hex(keys.encSeed),
    signPublic: hex(keys.signPublic),
    encPublic: hex(keys.encPublic),
  });

  write('canonical.json', canonicalCases);
  write('ids.json', {
    note: 'Test keys only. Seeds are SHA-256 of the label below.',
    seedLabel: 'xxii-md-v1/test-seed/<name>-sign|enc',
    keys: {
      deviceA: testKey(a),
      deviceB: testKey(b),
      recovery: testKey(recovery),
    },
    deviceA: {
      deviceId: bodyA.deviceId,
      descriptor: canonicalText(descriptorA),
    },
    deviceB: {
      deviceId: bodyB.deviceId,
      descriptor: canonicalText(descriptorB),
    },
    genesis: { text: genesis.text, userId: genesis.userId },
    genesisWithoutRecovery: { text: plain.text, userId: plain.userId },
    genesisAlternativeEncoding: {
      text: alternative,
      userId: genesis.userId,
      error: 'canonical/not-canonical',
    },
  });

  const wrongAlgorithm = hex(
    await suite.hash('device-id', concat(Uint8Array.of(2), a.signPublic)),
  );
  const resign = async (record, keys, purpose, limit) => {
    const body = {};
    for (const name in record) if (name !== 'sig') body[name] = record[name];
    const signature = await suite.sign(keys.signPrivate, purpose, body, limit);
    return { ...body, sig: b64u(signature) };
  };

  const G = genesis.record;
  const D = descriptorA;
  const text = canonicalText;
  const negatives = [];
  const add = (name, kind, input, error) =>
    negatives.push({ name, kind, input, error });

  const sigBytes = canonical.unb64u(G.sig, 64);
  const order = (1n << 252n) + 27742317777372353535851937790883648493n;
  let s = 0n;
  for (let i = 63; i >= 32; i--) s = (s << 8n) | BigInt(sigBytes[i]);
  const malleated = sigBytes.slice();
  let sum = s + order;
  for (let i = 32; i < 64; i++) {
    malleated[i] = Number(sum & 255n);
    sum >>= 8n;
  }

  const set = (record, name, value) => ({ ...record, [name]: value });
  const without = (record, name) => {
    const copy = { ...record };
    delete copy[name];
    return copy;
  };
  const inDevice = (name, value) =>
    set(G, 'device', set(G.device, name, value));
  const inRecovery = (name, value) =>
    set(G, 'recovery', set(G.recovery, name, value));
  const reversed = (record) =>
    Object.fromEntries(Object.entries(record).reverse());
  const zeros = b64u(new Uint8Array(32));
  const created0 = `"created":${created}`;

  const g = (name, input, error) => add(name, 'genesis', input, error);
  g(
    'tampered signature',
    text(set(G, 'sig', flip(G.sig))),
    'genesis/signature',
  );
  g('malleated S', text(set(G, 'sig', b64u(malleated))), 'genesis/signature');
  g('padded signature', text(set(G, 'sig', G.sig + '==')), 'genesis/signature');
  g(
    'signed by another key',
    text(await resign(G, b, 'genesis', 1024)),
    'genesis/signature',
  );
  g(
    'signed with device purpose',
    text(await resign(G, a, 'device', 1024)),
    'genesis/signature',
  );
  g('wrong suite', text(set(G, 'suite', 'xxii-md-v2')), 'genesis/suite');
  g('wrong suite case', text(set(G, 'suite', 'XXII-MD-V1')), 'genesis/suite');
  g('version downgrade', text(set(G, 'v', 0)), 'genesis/version');
  g('unknown version', text(set(G, 'v', 2)), 'genesis/version');
  g(
    'device version downgrade',
    text(inDevice('v', 0)),
    'genesis/device/version',
  );
  g(
    'device id with wrong algorithm byte',
    text(inDevice('deviceId', wrongAlgorithm)),
    'genesis/device/device-id',
  );
  g('unknown field', text(set(G, 'extra', 1)), 'genesis/fields');
  g('missing nonce', text(without(G, 'nonce')), 'genesis/fields');
  g(
    'recovery serial one',
    text(inRecovery('serial', 1)),
    'genesis/recovery-serial',
  );
  g('recovery extra field', text(inRecovery('extra', 1)), 'genesis/recovery');
  g(
    'small-order device enc',
    text(inDevice('enc', zeros)),
    'genesis/device/enc/small-order',
  );
  g(
    'bidi control in name',
    text(inDevice('name', 'La\u202eptop')),
    'genesis/device/name',
  );
  g(
    'unknown device kind',
    text(inDevice('kind', 'toaster')),
    'genesis/device/kind',
  );
  g(
    'negative created',
    text(G).replace(created0, '"created":-1'),
    'canonical/number',
  );
  g('whitespace', JSON.stringify(G, null, 1), 'canonical/not-canonical');
  g('reordered keys', JSON.stringify(reversed(G)), 'canonical/not-canonical');
  g(
    'escaped letter',
    text(G).replace('Laptop', 'La\\u0070top'),
    'canonical/not-canonical',
  );
  g(
    'duplicate key',
    text(G).replace('{"created"', '{"v":1,"created"'),
    'canonical/not-canonical',
  );
  g(
    'float created',
    text(G).replace(created0, `${created0}.0`),
    'canonical/not-canonical',
  );
  g('oversize', ' '.repeat(1100) + text(G), 'canonical/oversize');
  g(
    'oversize name',
    text(inDevice('name', 'x'.repeat(2000))),
    'canonical/oversize',
  );
  g('byte order mark', '\ufeff' + text(G), 'canonical/syntax');
  g('not an object', '[]', 'genesis/shape');

  const d = (name, input, error) => add(name, 'descriptor', input, error);
  d(
    'tampered signature',
    text(set(D, 'sig', flip(D.sig))),
    'descriptor/signature',
  );
  d(
    'signed by another key',
    text(await resign(D, b, 'device', 512)),
    'descriptor/signature',
  );
  d(
    'signed with genesis purpose',
    text(await resign(D, a, 'genesis', 512)),
    'descriptor/signature',
  );
  d('version downgrade', text(set(D, 'v', 0)), 'descriptor/version');
  d(
    'device id of another key',
    text(set(D, 'deviceId', bodyB.deviceId)),
    'descriptor/device-id',
  );
  d(
    'device id with wrong algorithm byte',
    text(set(D, 'deviceId', wrongAlgorithm)),
    'descriptor/device-id',
  );
  d(
    'name too long in bytes',
    text(set(D, 'name', '\u0442'.repeat(33))),
    'descriptor/name',
  );
  d('empty name', text(set(D, 'name', '')), 'descriptor/name');
  d(
    'decomposed name',
    JSON.stringify(set(D, 'name', 'e\u0301')),
    'canonical/normalization',
  );
  d('all-zero enc', text(set(D, 'enc', zeros)), 'descriptor/enc/small-order');
  d(
    'short sign key',
    text(set(D, 'sign', b64u(new Uint8Array(31)))),
    'descriptor/sign',
  );
  d('missing kind', text(without(D, 'kind')), 'descriptor/fields');
  d('null kind', text(set(D, 'kind', null)), 'descriptor/kind');
  d('whitespace', JSON.stringify(D, null, 1), 'canonical/not-canonical');
  d('oversize', ' '.repeat(600) + text(D), 'canonical/oversize');

  write('identity-negative.json', negatives);

  const deviceKeys = await import(STATIC + 'device-keys.js');
  const keysetOf = (keys) => ({
    sign: {
      publicKey: keys.signPublic,
      pkcs8: suite.seedToPkcs8('ed25519', keys.signSeed),
    },
    enc: {
      publicKey: keys.encPublic,
      pkcs8: suite.seedToPkcs8('x25519', keys.encSeed),
    },
  });
  const built = await deviceKeys.buildKeyset({
    keys: keysetOf(a),
    seq: 1,
    createdAt: created,
  });
  const other = keysetOf(b);
  const rechecked = async (change) => {
    const record = { ...built.record, ...change };
    delete record.check;
    const check = await deviceKeys.checksumOf(record);
    return canonicalText({ ...record, check });
  };
  const wrongSeed = (kind, name) => ({
    pub: built.record[name].pub,
    pkcs8: b64u(kind === 'ed25519' ? other.sign.pkcs8 : other.enc.pkcs8),
  });
  const badCheck = { ...built.record, check: flip64(built.record.check) };
  const keysetInvalid = [
    ['bad checksum', canonicalText(badCheck), 'keyset/checksum'],
    ['truncated', built.text.slice(0, 200), 'canonical/syntax'],
    [
      'whitespace',
      JSON.stringify(built.record, null, 1),
      'canonical/not-canonical',
    ],
    [
      'signing key of another pair',
      await rechecked({ sign: wrongSeed('ed25519', 'sign') }),
      'keyset/sign-mismatch',
    ],
    [
      'agreement key of another pair',
      await rechecked({ enc: wrongSeed('x25519', 'enc') }),
      'keyset/enc-mismatch',
    ],
    [
      'device id of another key',
      await rechecked({ deviceId: bodyB.deviceId }),
      'keyset/device-id',
    ],
    ['unknown version', await rechecked({ v: 2 }), 'keyset/version'],
    ['unknown suite', await rechecked({ suite: 'xxii-md-v0' }), 'keyset/suite'],
    ['zero sequence', await rechecked({ seq: 0 }), 'keyset/seq'],
  ].map(([name, text, error]) => ({ name, text, error }));
  write('keyset.json', {
    note: 'Test keys only. Browser slot record of device A.',
    valid: { text: built.text, deviceId: built.deviceId },
    invalid: keysetInvalid,
  });
};

main();
