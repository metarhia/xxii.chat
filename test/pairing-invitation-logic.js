'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/pairing-build.js');

const { NOW, ORIGIN } = build;

const setup = async () => {
  const lib = await build.load();
  const w = await build.world(lib);
  const { state } = await lib.membership.readStart(w.genesis.text);
  const { a } = w.devices;
  const make = (extra = {}) =>
    lib.invite.createInvitation({
      method: 'qr',
      user: state.userId,
      admin: a.deviceId,
      head: state.head,
      origin: ORIGIN,
      now: NOW,
      ...extra,
    });
  return { lib, make };
};

const codeOf = (task) => {
  try {
    task();
  } catch (error) {
    return error.code;
  }
  return '';
};

test('An invitation carries a fresh 128-bit secret and expires', async () => {
  const { lib, make } = await setup();
  const one = make();
  const two = make();
  assert.notEqual(one.secret, two.secret);
  assert.notEqual(one.id, two.id);
  assert.equal(lib.canonical.unb64u(one.secret).length, 16);
  assert.equal(one.exp, NOW + lib.invite.DEFAULT_TTL_MS);
  assert.equal(make({ ttl: 60000 }).exp, NOW + 60000);
  const ttl = (value) => () => make({ ttl: value });
  assert.equal(codeOf(ttl(1000)), 'invite/ttl');
  assert.equal(codeOf(ttl(31 * 60000)), 'invite/ttl');
  assert.equal(make({ method: 'code' }).secret, null);
});

test('The compact text round trips and stays small', async () => {
  const { lib, make } = await setup();
  const invite = make({ preset: 'storage', history: 'none' });
  const text = lib.invite.encodeInvitation(invite);
  assert.ok(text.length < 300);
  assert.deepEqual(lib.invite.parseInvitation(text, NOW), invite);
  const expired = () => lib.invite.parseInvitation(text, invite.exp);
  assert.equal(codeOf(expired), 'invite/expired');
  const cut = () => lib.invite.parseInvitation(text.slice(0, -8), NOW);
  assert.notEqual(codeOf(cut), '');
  const alien = () => lib.invite.parseInvitation('nope', NOW);
  assert.equal(codeOf(alien), 'invite/format');
  const noSecret = make({ method: 'code' });
  assert.equal(
    codeOf(() => lib.invite.encodeInvitation(noSecret)),
    'invite/secret',
  );
});

test('The link keeps the secret in the fragment only', async () => {
  const { lib, make } = await setup();
  const invite = make({ method: 'link' });
  const link = lib.invite.invitationLink(invite);
  const url = new URL(link);
  assert.equal(url.origin, ORIGIN);
  assert.equal(url.pathname, '/');
  assert.equal(url.search, '');
  assert.ok(url.hash.startsWith('#pair='));
  assert.ok(!link.slice(0, link.indexOf('#')).includes(invite.secret));
  const parsed = lib.invite.parseInvitationLink(link, { origin: ORIGIN });
  assert.deepEqual(parsed, invite);
  const query = link.replace('/#', '/?x=1#');
  assert.equal(
    codeOf(() => lib.invite.parseInvitationLink(query)),
    'invite/link',
  );
  const other = () =>
    lib.invite.parseInvitationLink(link, { origin: 'https://other.example' });
  assert.equal(codeOf(other), 'invite/other');
  const forged = link.replace('chat.example', 'evil.example');
  assert.equal(
    codeOf(() => lib.invite.parseInvitationLink(forged)),
    'invite/origin',
  );
  const path = link.replace('/#', '/x#');
  assert.equal(
    codeOf(() => lib.invite.parseInvitationLink(path)),
    'invite/link',
  );
  assert.equal(lib.invite.linkFragment(link), url.hash);
});

test('Only secure origins are accepted', async () => {
  const { lib, make } = await setup();
  assert.equal(
    codeOf(() => make({ origin: 'http://chat.example' })),
    'invite/origin',
  );
  assert.equal(
    codeOf(() => make({ origin: ORIGIN + '/x' })),
    'invite/origin',
  );
  assert.equal(
    codeOf(() => make({ origin: 'https://u:p@chat.example' })),
    'invite/origin',
  );
  assert.ok(make({ origin: 'http://localhost:8000' }));
  assert.ok(lib.invite.isOrigin('https://chat.example:8443'));
});

test('Numeric codes are uniform locators with strict parsing', async () => {
  const { lib } = await setup();
  const seen = new Set();
  for (let i = 0; i < 200; i++) seen.add(lib.invite.createCode());
  assert.ok(seen.size > 190);
  for (const code of seen) assert.match(code, /^\d{8}$/);
  const fixed = lib.invite.createCode(() => Uint8Array.of(0, 0, 0, 7));
  assert.equal(fixed, '00000007');
  const skipped = [
    Uint8Array.of(255, 255, 255, 255),
    Uint8Array.of(0, 0, 0, 5),
  ];
  assert.equal(
    lib.invite.createCode(() => skipped.shift()),
    '00000005',
  );
  assert.equal(lib.invite.formatCode('12345678'), '1234 5678');
  assert.equal(lib.invite.parseCode('1234 5678'), '12345678');
  assert.equal(lib.invite.parseCode('1234-5678'), '12345678');
  assert.equal(
    codeOf(() => lib.invite.parseCode('1234567')),
    'invite/code',
  );
  assert.equal(
    codeOf(() => lib.invite.parseCode('1234 567a')),
    'invite/code',
  );
  const target = lib.invite.codeTarget({ origin: ORIGIN });
  assert.equal(target.secret, undefined);
  const secretive = () =>
    lib.invite.codeTarget({ origin: ORIGIN, method: 'qr' });
  assert.equal(codeOf(secretive), 'invite/method');
});
