'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');

const now = 1700000000000;
const week = 7 * 86400000;
const endpoint = 'https://bob.example';
const home = {
  endpoint,
  fingerprint: 'a'.repeat(64),
  replica: '11111111-1111-4111-8111-111111111111',
};
const userId = 'b'.repeat(64);
const token = Buffer.alloc(32, 2).toString('base64url');
const invite = { v: 3, userId, home, token, expires: now + week };
const load = () => import('../application/static/contact-invitation.js');

const linkOf = (raw, origin = endpoint) =>
  `${origin}/#contact=${Buffer.from(raw).toString('base64url')}`;

test('link, QR and token hash all carry the same invitation', async () => {
  const lib = await load();
  const { invitationQr } =
    await import('../application/static/invitation-qr.js');
  const { decodeQr } = await import('../application/static/qr.js');
  const { canonicalText } = await import('../application/static/canonical.js');
  const { token, hash } = await lib.createToken();
  const bytes = Buffer.from(token, 'base64url');
  assert.equal(bytes.length, 32);
  assert.equal(hash, createHash('sha256').update(bytes).digest('base64url'));
  assert.notEqual(token, (await lib.createToken()).token);
  for (const size of [endpoint.length, 256]) {
    const origin = endpoint.padEnd(size, 'a');
    const data = { ...invite, home: { ...home, endpoint: origin } };
    const link = lib.invitationLink(data, now);
    assert.equal(link, linkOf(canonicalText(data), origin));
    assert.deepEqual(lib.readInvitation(link, '', now), data);
    const qr = invitationQr(link);
    if (size === 256) {
      const hash = createHash('sha256').update(Buffer.concat(qr.rows));
      const expected =
        '7641e1dcd5ee740ee4ae671c4f63909b3508b2e268f29ecce04db689304fbbe9';
      assert.equal(hash.digest('hex'), expected);
    } else {
      assert.equal(decodeQr(qr.rows), link);
    }
  }
});

test('only canonical, unexpired invitations for someone else', async () => {
  const { readInvitation, invitationLink } = await load();
  const { canonicalText } = await import('../application/static/canonical.js');
  const link = linkOf(canonicalText(invite));
  const invalid = { code: 'conversation/invalid' };
  const reject = (link, id = '') =>
    assert.throws(() => readInvitation(link, id, now), invalid);
  reject(link, userId);
  assert.throws(() => readInvitation(link, '', now + week), invalid);
  for (const raw of [
    null,
    '',
    `${link}=`,
    `${link}&x`,
    `${link}#`,
    `${link}\n`,
    link.replace(endpoint, 'https://other.example'),
    link.replace('/#', '/?#'),
    linkOf(' '.repeat(2049)),
    linkOf('é'.repeat(1025)),
    linkOf(JSON.stringify(invite)),
    linkOf(Buffer.of(255)),
  ]) {
    reject(raw);
  }
  const check = (data) => {
    reject(linkOf(canonicalText(data), data.home?.endpoint));
    assert.throws(() => invitationLink(data, now), invalid);
  };
  for (const patch of [
    { v: 2 },
    { extra: 1 },
    { expires: now },
    { expires: now + week + 1 },
    { expires: 'never' },
    { home: null },
    { userId: 'a'.repeat(63) },
    { userId: 'A'.repeat(64) },
    { token: `${token}A` },
    { token: token.slice(1) },
    { token: `${token}=` },
    { token: '!' },
  ]) {
    check({ ...invite, ...patch });
  }
  for (const patch of [
    { extra: 1 },
    { fingerprint: 'f'.repeat(65) },
    { fingerprint: null },
    { fingerprint: 'F'.repeat(64) },
    { replica: 'x' },
    { replica: null },
  ]) {
    check({ ...invite, home: { ...home, ...patch } });
  }
  for (const origin of [
    'http://bob.example',
    'http://localhost',
    'wss://bob.example',
    'https://a@bob.example',
    'https://BOB.example',
    `${endpoint}:443`,
    `${endpoint}?x`,
    `${endpoint}#x`,
    `${endpoint}/`,
    `${endpoint}/path`,
    endpoint.padEnd(257, 'a'),
  ]) {
    check({ ...invite, home: { ...home, endpoint: origin } });
  }
});

test('the token leaves the address and history at once', async () => {
  const { takeContactFragment } = await load();
  const replaced = [];
  const past = {
    state: { step: 1 },
    replaceState: (...args) => replaced.push(args),
  };
  const where = (hash) => ({
    hash,
    href: `${endpoint}/?a=1${hash}`,
    pathname: '/',
    search: '?a=1',
  });
  assert.equal(takeContactFragment(where('#pair=x'), past), '');
  assert.equal(takeContactFragment(where(''), past), '');
  assert.deepEqual(replaced, []);
  const link = takeContactFragment(where('#contact=AAAA'), past);
  assert.equal(link, `${endpoint}/?a=1#contact=AAAA`);
  assert.deepEqual(replaced, [[{ step: 1 }, '', '/?a=1']]);
});

test('a node on this computer needs no certificate', async () => {
  const { originOf, isHome } =
    await import('../application/static/node-home.js');
  const local = [
    'http://localhost:8000',
    'http://chat.localhost',
    'http://127.0.0.1:8000',
    'http://127.0.0.2:8000',
    'http://[::1]:8000',
  ];
  for (const endpoint of local) {
    assert.equal(originOf(`${endpoint}/`), endpoint);
    assert.equal(isHome({ ...home, endpoint }), true, endpoint);
  }
  const remote = [
    'http://10.0.0.2',
    'http://0.0.0.0',
    'http://localhost.example',
    'http://127.0.0.1.example',
    'ws://localhost',
  ];
  for (const endpoint of remote) {
    assert.throws(() => originOf(endpoint), /Use the HTTPS origin/, endpoint);
    assert.equal(isHome({ ...home, endpoint }), false, endpoint);
  }
});

test('a home in the own network is reached only from there', async () => {
  const { isReachable } = await import('../application/static/node-home.js');
  const inner = [
    'https://192.168.1.1',
    'https://10.0.0.138:8443',
    'https://127.0.0.1:9229',
    'https://2130706433',
    'https://localhost:631',
    'https://a.localhost',
    'https://localhost.',
    'https://[::1]',
    'https://[::]',
    'https://[fe80::1]',
    'https://[fec0::1]',
    'https://[fd00::1]',
    'https://[::ffff:127.0.0.1]',
    'https://[::ffff:10.1.2.3]',
    'https://[::7f00:1]',
    'https://[64:ff9b::a00:1]',
    'https://[64:ff9b:1::1]',
    'https://[2002:7f00:1::]',
    'https://169.254.169.254',
    'https://172.20.0.1',
    'https://100.64.1.1',
    'https://198.18.0.1',
    'https://192.0.0.8',
    'https://0.0.0.0',
    'https://router.local',
    'https://db.internal',
    'https://router',
  ];
  const outer = [
    endpoint,
    'https://8.8.8.8',
    'https://172.32.0.1',
    'https://[2001:db8::1]',
    'https://[::ffff:8.8.8.8]',
    'https://[64:ff9b::808:808]',
  ];
  for (const origin of inner) {
    assert.equal(isReachable(origin, endpoint), false, origin);
    assert.equal(isReachable(origin), false, origin);
    assert.equal(isReachable(origin, 'https://10.0.0.1'), true, origin);
  }
  for (const origin of outer) {
    assert.equal(isReachable(origin, endpoint), true, origin);
    assert.equal(isReachable(origin, 'https://[::1]:8443'), true, origin);
  }
});

test('the longest invitation also opens from a QR image', async () => {
  const { invitationLink } = await load();
  const { invitationQr, readInvitationImage } =
    await import('../application/static/invitation-qr.js');
  const origin = endpoint.padEnd(256, 'a');
  const data = { ...invite, home: { ...home, endpoint: origin } };
  const link = invitationLink(data, now);
  const { rows, size } = invitationQr(link);
  const width = (size + 8) * 3;
  const pixels = new Uint8Array(width * width * 4).fill(255);
  for (let y = 0; y < size * 3; y++) {
    for (let x = 0; x < size * 3; x++) {
      if (!rows[Math.floor(y / 3)][Math.floor(x / 3)]) continue;
      const start = ((y + 12) * width + x + 12) * 4;
      pixels.fill(0, start, start + 3);
    }
  }
  const image = { data: pixels, width, height: width };
  assert.equal(readInvitationImage(image), link);
  pixels.fill(255);
  assert.equal(readInvitationImage(image), null);
});
