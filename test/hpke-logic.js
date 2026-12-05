'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const primitives = require('./fixtures/multi-device/primitives.json');
const a1 = require('./fixtures/multi-device/hpke-rfc9180-a1.json');
const dir = './fixtures/multi-device/';
const suite256 = require(dir + 'hpke-x25519-sha256-aes256gcm.json');

const loadSuite = () => import('../application/static/suite.js');
const loadHpke = () => import('../application/static/hpke.js');
const loadCanonical = () => import('../application/static/canonical.js');

const bytes = (text) => Uint8Array.from(Buffer.from(text, 'hex'));
const hex = (data) => Buffer.from(data).toString('hex');

test('Ed25519 matches RFC 8032 and rejects malleated S', async () => {
  const suite = await loadSuite();
  for (const item of primitives.ed25519) {
    const pkcs8 = suite.seedToPkcs8('ed25519', bytes(item.secret));
    assert.equal(hex(await suite.publicOf('ed25519', pkcs8)), item.public);
    const key = await suite.importPrivate('ed25519', pkcs8);
    const message = bytes(item.message);
    const signature = await suite.signBytes(key, message);
    assert.equal(hex(signature), item.signature, item.name);
    const publicKey = bytes(item.public);
    assert.equal(await suite.verifyBytes(publicKey, message, signature), true);
    const wrong = message.length ? message.slice(1) : Uint8Array.of(1);
    assert.equal(await suite.verifyBytes(publicKey, wrong, signature), false);
  }
  const first = primitives.ed25519[0];
  const signature = bytes(first.signature);
  const order = (1n << 252n) + 27742317777372353535851937790883648493n;
  let s = 0n;
  for (let i = 63; i >= 32; i--) s = (s << 8n) | BigInt(signature[i]);
  let sum = s + order;
  const malleated = signature.slice();
  for (let i = 32; i < 64; i++) {
    malleated[i] = Number(sum & 255n);
    sum >>= 8n;
  }
  const publicKey = bytes(first.public);
  const empty = new Uint8Array(0);
  assert.equal(await suite.verifyBytes(publicKey, empty, malleated), false);
  assert.equal(
    await suite.verifyBytes(publicKey, empty, signature.slice(1)),
    false,
  );
});

test('X25519 matches RFC 7748 and rejects small-order points', async () => {
  const suite = await loadSuite();
  const v = primitives.x25519;
  const alice = suite.seedToPkcs8('x25519', bytes(v.alicePrivate));
  const bob = suite.seedToPkcs8('x25519', bytes(v.bobPrivate));
  assert.equal(hex(await suite.publicOf('x25519', alice)), v.alicePublic);
  assert.equal(hex(await suite.publicOf('x25519', bob)), v.bobPublic);
  const key = await suite.importPrivate('x25519', alice);
  const shared = await suite.deriveSecret(key, bytes(v.bobPublic));
  assert.equal(hex(shared), v.shared);
  const small = [new Uint8Array(32), bytes('01' + '00'.repeat(31))];
  small.push(bytes('ec' + 'ff'.repeat(30) + '7f'));
  small.push(bytes('ed' + 'ff'.repeat(30) + 'ff'));
  for (const point of small) {
    assert.equal(suite.isSmallOrder(point), true);
    await assert.rejects(suite.deriveSecret(key, point), /small-order/);
  }
  assert.equal(suite.isSmallOrder(bytes(v.bobPublic)), false);
});

test('HKDF matches RFC 5869 in both forms', async () => {
  const suite = await loadSuite();
  for (const item of primitives.hkdf) {
    const ikm = bytes(item.ikm);
    const salt = bytes(item.salt);
    const info = bytes(item.info);
    const prk = await suite.hkdfExtract(salt, ikm);
    assert.equal(hex(prk), item.prk, item.name);
    const expanded = await suite.hkdfExpand(prk, info, item.length);
    assert.equal(hex(expanded), item.okm, item.name);
    const direct = await suite.hkdf(ikm, salt, info, item.length);
    assert.equal(hex(direct), item.okm, item.name);
  }
});

test('AES-256-GCM and SHA-256 known answers', async () => {
  const suite = await loadSuite();
  for (const item of primitives.aesGcm256) {
    const key = bytes(item.key);
    const nonce = bytes(item.iv);
    const plain = bytes(item.plaintext);
    const aad = bytes(item.aad);
    const sealed = await suite.aesSeal(key, nonce, plain, aad);
    assert.equal(hex(sealed), item.ciphertext + item.tag, item.name);
    assert.deepEqual(await suite.aesOpen(key, nonce, sealed, aad), plain);
    const bad = sealed.slice();
    bad[0] ^= 1;
    await assert.rejects(suite.aesOpen(key, nonce, bad, aad), /aes\/open/);
  }
  const digest = await suite.sha256(bytes(primitives.sha256.message));
  assert.equal(hex(digest), primitives.sha256.digest);
});

test('domain separated hashes and signatures differ per purpose', async () => {
  const suite = await loadSuite();
  const { utf8 } = await loadCanonical();
  const data = utf8('same bytes');
  const one = await suite.hash('user-id', data);
  const two = await suite.hash('device-id', data);
  assert.notEqual(hex(one), hex(two));
  const pair = await suite.generateSigning();
  const body = { a: 1 };
  const signature = await suite.sign(pair.privateKey, 'event', body);
  const publicKey = pair.publicKey;
  assert.equal(await suite.verify(publicKey, 'event', body, signature), true);
  assert.equal(await suite.verify(publicKey, 'device', body, signature), false);
  await assert.rejects(suite.sign(pair.privateKey, 'nope', body), /purpose/);
});

test('runtime supports the suite', async () => {
  const suite = await loadSuite();
  const report = await suite.checkSuite();
  assert.deepEqual(report, {
    supported: true,
    suite: 'xxii-md-v1',
    missing: [],
  });
});

const aesWith = async (key, nonce, aad, plain) => {
  const subtle = globalThis.crypto.subtle;
  const imported = await subtle.importKey('raw', key, 'AES-GCM', false, [
    'encrypt',
  ]);
  const params = { name: 'AES-GCM', iv: nonce, additionalData: aad };
  return new Uint8Array(await subtle.encrypt(params, imported, plain));
};

const xorSeq = (nonce, seq) => {
  const result = nonce.slice();
  for (let i = 0; i < 8; i++) {
    result[11 - i] ^= Number((BigInt(seq) >> BigInt(8 * i)) & 255n);
  }
  return result;
};

const checkSetup = async (v, ids) => {
  const hpke = await loadHpke();
  const ephemeral = await hpke.deriveKeyPair(bytes(v.ikmE));
  const recipient = await hpke.deriveKeyPair(bytes(v.ikmR));
  assert.equal(hex(ephemeral.seed), v.skEm);
  assert.equal(hex(ephemeral.publicKey), v.pkEm);
  assert.equal(hex(recipient.seed), v.skRm);
  assert.equal(hex(recipient.publicKey), v.pkRm);
  const info = bytes(v.info);
  const sender = await hpke.setupBaseSForTest(
    recipient.publicKey,
    info,
    ephemeral.seed,
    ids,
  );
  assert.equal(hex(sender.enc), v.enc);
  assert.equal(hex(sender.sharedSecret), v.shared_secret);
  const context = sender.context;
  assert.equal(hex(context.key), v.key);
  assert.equal(hex(context.baseNonce), v.base_nonce);
  assert.equal(hex(context.exporterSecret), v.exporter_secret);
  const receiver = await hpke.setupBaseRForTest(
    bytes(v.enc),
    recipient,
    info,
    ids,
  );
  assert.equal(hex(receiver.sharedSecret), v.shared_secret);
  assert.equal(hex(receiver.context.key), v.key);
  for (const item of v.exports) {
    const exporterContext = bytes(item.exporter_context);
    const value = await hpke.exportSecret(context, exporterContext, item.L);
    assert.equal(hex(value), item.exported_value);
  }
  return { hpke, context, recipient };
};

test('HPKE reproduces RFC 9180 A.1 key schedule and exports', async () => {
  const v = a1.vector;
  const ids = { aeadId: 1, keyLength: 16 };
  const { context } = await checkSetup(v, ids);
  for (const item of v.encryptions) {
    const nonce = xorSeq(context.baseNonce, item.seq);
    assert.equal(hex(nonce), item.nonce);
    const sealed = await aesWith(
      context.key,
      nonce,
      bytes(item.aad),
      bytes(item.pt),
    );
    assert.equal(hex(sealed), item.ct, `seq ${item.seq}`);
  }
});

test('HPKE reproduces the X25519/HKDF-SHA256/AES-256-GCM vector', async () => {
  const v = suite256.vector;
  const ids = { aeadId: 2, keyLength: 32 };
  const { hpke, context, recipient } = await checkSetup(v, ids);
  const receiver = await hpke.setupBaseR(
    bytes(v.enc),
    recipient,
    bytes(v.info),
  );
  for (const item of v.encryptions) {
    context.seq = item.seq;
    receiver.seq = item.seq;
    const sealed = await hpke.seal(context, bytes(item.aad), bytes(item.pt));
    assert.equal(hex(sealed), item.ct, `seq ${item.seq}`);
    const opened = await hpke.open(receiver, bytes(item.aad), bytes(item.ct));
    assert.equal(hex(opened), item.pt, `seq ${item.seq}`);
    assert.equal(context.seq, item.seq + 1);
  }
});

test('HPKE one-shot seal and open round trip and fail closed', async () => {
  const hpke = await loadHpke();
  const suite = await loadSuite();
  const { utf8 } = await loadCanonical();
  const pair = await suite.generateAgreement();
  const recipient = { privateKey: pair.privateKey, publicKey: pair.publicKey };
  const info = utf8('info');
  const aad = utf8('aad');
  const plain = utf8('secret content key');
  const sealed = await hpke.sealBase(pair.publicKey, info, aad, plain);
  assert.equal(sealed.enc.length, 32);
  assert.equal(sealed.ct.length, plain.length + 16);
  const opened = await hpke.openBase(
    sealed.enc,
    recipient,
    info,
    aad,
    sealed.ct,
  );
  assert.deepEqual(opened, plain);
  const other = await suite.generateAgreement();
  const stranger = { privateKey: other.privateKey, publicKey: other.publicKey };
  const fails = [
    () => hpke.openBase(sealed.enc, stranger, info, aad, sealed.ct),
    () => hpke.openBase(sealed.enc, recipient, utf8('other'), aad, sealed.ct),
    () => hpke.openBase(sealed.enc, recipient, info, utf8('other'), sealed.ct),
    () => hpke.openBase(other.publicKey, recipient, info, aad, sealed.ct),
    () => hpke.openBase(new Uint8Array(32), recipient, info, aad, sealed.ct),
  ];
  for (const attempt of fails) await assert.rejects(attempt());
  const tampered = sealed.ct.slice();
  tampered[3] ^= 1;
  const bad = hpke.openBase(sealed.enc, recipient, info, aad, tampered);
  await assert.rejects(bad, /aes\/open/);
  const again = await hpke.sealBase(pair.publicKey, info, aad, plain);
  assert.notDeepEqual(again.enc, sealed.enc);
});
