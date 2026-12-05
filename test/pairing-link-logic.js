'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/pairing-build.js');

const { NOW, ORIGIN } = build;

const load = () => import('../application/static/pairing-link.js');

const invitation = async (method = 'link', origin = ORIGIN) => {
  const lib = await build.load();
  const w = await build.world(lib);
  const { state } = await lib.membership.readStart(w.genesis.text);
  const invite = lib.invite.createInvitation({
    method,
    user: state.userId,
    admin: w.devices.a.deviceId,
    head: state.head,
    origin,
    now: NOW,
  });
  return { lib, invite };
};

const fakePage = (hash) => {
  const calls = [];
  const where = { hash, pathname: '/chat', search: '?other=1' };
  const past = { state: { n: 1 }, replaceState: (...a) => calls.push(a) };
  return { where, past, calls };
};

test('a pairing fragment is read once and scrubbed', async () => {
  const { takePairFragment } = await load();
  const { lib, invite } = await invitation();
  const link = lib.invite.invitationLink(invite);
  const hash = link.slice(link.indexOf('#'));
  const page = fakePage(hash);
  assert.equal(takePairFragment(page.where, page.past), hash);
  assert.deepEqual(page.calls, [[{ n: 1 }, '', '/chat?other=1']]);
});

test('other fragments and empty addresses are left alone', async () => {
  const { takePairFragment } = await load();
  for (const hash of ['', '#', '#call=abc', '#pairing', '#x#pair=1']) {
    const page = fakePage(hash);
    assert.equal(takePairFragment(page.where, page.past), '');
    assert.deepEqual(page.calls, []);
  }
});

test('pasted text is classified without contacting anything', async () => {
  const { inspectText } = await load();
  const { lib, invite } = await invitation('link');
  const link = lib.invite.invitationLink(invite);
  const fragment = link.slice(link.indexOf('#'));
  const here = inspectText(link, ORIGIN, NOW);
  assert.deepEqual(here, {
    kind: 'invite',
    origin: ORIGIN,
    isHere: true,
    expires: invite.exp,
  });
  assert.deepEqual(inspectText(`  ${fragment}\n`, ORIGIN, NOW), here);
  const other = inspectText(link, 'https://other.example', NOW);
  assert.equal(other.isHere, false);
  assert.equal(other.origin, ORIGIN);
  const qr = (await invitation('qr')).invite;
  const text = lib.invite.encodeInvitation(qr);
  assert.equal(inspectText(text, ORIGIN, NOW).kind, 'invite');
  assert.deepEqual(inspectText('1234 5678', ORIGIN, NOW), {
    kind: 'code',
    code: '12345678',
  });
  assert.deepEqual(inspectText('   ', ORIGIN), { kind: 'empty' });
  assert.equal(inspectText('hello', ORIGIN).kind, 'invalid');
  assert.equal(
    inspectText(text, ORIGIN, invite.exp + 1).code,
    'invite/expired',
  );
  const tampered = text.slice(0, -4) + 'AAAA';
  assert.equal(inspectText(tampered, ORIGIN, NOW).kind, 'invalid');
});
