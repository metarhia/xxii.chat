'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/pairing-build.js');

const { NOW, ORIGIN } = build;
const { setup, inviteFor, adminOf, joinOf, start, finish, admit } = build;

const parse = (text) => JSON.parse(text);

const retype = (text, change) => JSON.stringify(change(parse(text)));

const swapped = (ctx, label) => {
  const { a, b, c } = ctx.w.devices;
  return { a, b, c }[label];
};

const flow = async (ctx, method, state, admin, device) => {
  const run = await start(ctx, method, state, admin, device);
  await finish(ctx, run);
  const done = await admit(ctx, run);
  return { ...run, done };
};

test('A substituted ephemeral key breaks key confirmation', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b } = w.devices;
  const other = await lib.suite.generateAgreement();
  const hit = (text) => {
    const record = parse(text);
    if (record.t !== 'offer') return text;
    record.eph = lib.canonical.b64u(other.publicKey);
    return lib.canonical.canonicalText(record);
  };
  const invite = inviteFor(ctx, 'qr', state, a);
  const admin = await adminOf(ctx, invite, state, a);
  const target = lib.invite.parseInvitation(
    lib.invite.encodeInvitation(invite),
  );
  const made = await joinOf(ctx, target, b);
  const r = build.relay(lib, build.side(a, admin), build.side(b, made.session));
  r.tamper = (from, text) => (from === 'a' ? hit(text) : text);
  r.sendB(made.out);
  await r.pump();
  assert.equal(r.b.session.status, 'failed');
  assert.equal(r.b.session.error, 'aes/open');
  assert.equal(r.b.session.keys, null);
});

test('A substituted descriptor is rejected', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b, c } = w.devices;
  const swap = (device, kind) => (from, text) => {
    const record = parse(text);
    if (record.t !== kind) return text;
    record.device = device.record;
    return lib.canonical.canonicalText(record);
  };
  const invite = inviteFor(ctx, 'qr', state, a);
  const target = lib.invite.parseInvitation(
    lib.invite.encodeInvitation(invite),
  );
  const run = async (tamper) => {
    const admin = await adminOf(ctx, invite, state, a);
    const made = await joinOf(ctx, target, b);
    const side = build.side;
    const r = build.relay(lib, side(a, admin), side(b, made.session));
    r.tamper = tamper;
    r.sendB(made.out);
    await r.pump();
    return r;
  };
  const toB = await run(swap(c, 'offer'));
  assert.equal(toB.b.session.error, 'pairing/admin');
  const toA = await run(swap(c, 'hello'));
  assert.equal(toA.b.session.status, 'failed');
  assert.equal(toA.b.session.error, 'aes/open');
});

test('Replayed and reflected messages fail', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b } = w.devices;
  const run = await start(ctx, 'qr', state, a, b);
  const proofs = run.r.log.filter(({ text }) => parse(text).t === 'sealed');
  const fromB = proofs.find((entry) => entry.from === 'b');
  const fromA = proofs.find((entry) => entry.from === 'a');
  const again = await lib.session.receive(run.a.session, fromB.text, NOW);
  assert.equal(again.error, 'pairing/replay');
  assert.equal(again.session.status, 'failed');
  const mirror = await lib.session.receive(run.b.session, fromB.text, NOW);
  assert.equal(mirror.session.status, 'failed');
  assert.ok(mirror.error === 'pairing/replay' || mirror.error === 'aes/open');
  const echo = await lib.session.receive(run.a.session, fromA.text, NOW);
  assert.equal(echo.session.status, 'failed');
  const dead = await lib.session.receive(again.session, fromB.text, NOW);
  assert.equal(dead.error, 'pairing/closed');
});

test('A wrong verification string aborts and never admits', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b } = w.devices;
  const run = await start(ctx, 'code', state, a, b, []);
  const none = await lib.session.approve(run.b.session, { rev: 1 }, NOW);
  assert.equal(none.error, 'pairing/sas');
  const wrong = await lib.session.approve(
    run.a.session,
    { rev: 1, sas: '0000 0000' },
    NOW,
  );
  assert.equal(wrong.error, 'pairing/sas');
  assert.equal(wrong.session.status, 'failed');
  assert.equal(wrong.session.keys, null);
  const parsed = parse(wrong.out[0]);
  assert.equal(parsed.t, 'cancel');
  const peer = await lib.session.receive(run.b.session, wrong.out[0], NOW);
  assert.equal(peer.session.status, 'cancelled');
});

test('A wrong invitation secret never authenticates', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b } = w.devices;
  const invite = inviteFor(ctx, 'qr', state, a);
  const admin = await adminOf(ctx, invite, state, a);
  const secret = lib.canonical.b64u(new Uint8Array(16).fill(9));
  const target = { ...invite, secret };
  const made = await joinOf(ctx, target, b);
  const r = build.relay(lib, build.side(a, admin), build.side(b, made.session));
  r.sendB(made.out);
  await r.pump();
  assert.equal(r.a.session.status, 'failed');
  assert.equal(r.b.session.status, 'failed');
  assert.equal(r.a.session.terms, null);
});

test('An expired invitation stops the exchange', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b } = w.devices;
  const invite = inviteFor(ctx, 'qr', state, a, { ttl: 60000 });
  const admin = await adminOf(ctx, invite, state, a);
  const target = lib.invite.parseInvitation(
    lib.invite.encodeInvitation(invite),
  );
  const made = await joinOf(ctx, target, b);
  const late = invite.exp + 1;
  const result = await lib.session.receive(admin, made.out[0], late);
  assert.equal(result.session.status, 'expired');
  assert.equal(result.error, 'pairing/expired');
  const old = () =>
    lib.invite.parseInvitation(lib.invite.encodeInvitation(invite), late);
  assert.throws(old, { code: 'invite/expired' });
  const run = await start(ctx, 'qr', state, a, b);
  const soon = await lib.session.approve(
    run.b.session,
    { rev: 1 },
    run.a.session.exp,
  );
  assert.equal(soon.session.status, 'expired');
  const swept = lib.session.expire(run.a.session, run.a.session.exp);
  assert.equal(swept.status, 'expired');
});

test('Changing terms after confirmation blocks the commit', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b } = w.devices;
  const run = await start(ctx, 'qr', state, a, b);
  await finish(ctx, run);
  assert.equal(run.a.session.status, 'confirmed');
  const changed = await lib.session.setTerms(
    run.a.session,
    { kind: 'storage' },
    NOW,
  );
  run.a.session = changed.session;
  assert.equal(run.a.session.status, 'authenticated');
  const before = ctx.account.state().head;
  const refused = await lib.session.admit(run.a.session, {
    add: run.add,
    now: NOW,
  });
  assert.equal(refused.error, 'pairing/state');
  assert.equal(refused.admitted, undefined);
  assert.equal(ctx.account.state().head, before);
});

test('Concurrent joiners cannot share one invitation', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b, c } = w.devices;
  const run = await start(ctx, 'qr', state, a, b);
  const invite = run.invite;
  const target = lib.invite.parseInvitation(
    lib.invite.encodeInvitation(invite),
  );
  const rival = await joinOf(ctx, target, c);
  const result = await lib.session.receive(run.a.session, rival.out[0], NOW);
  assert.equal(result.session.status, 'failed');
  assert.equal(result.error, 'pairing/state');
});

test('Commit-reveal binds the late party in SAS mode', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b } = w.devices;
  const invite = inviteFor(ctx, 'code', state, a);
  const make = async () => {
    const admin = await adminOf(ctx, invite, state, a);
    const target = lib.invite.codeTarget({ origin: ORIGIN });
    const made = await joinOf(ctx, target, b, { id: invite.id });
    return { admin, made };
  };
  const one = await make();
  const early = parse(
    (await lib.session.receive(one.admin, one.made.out[0], NOW)).out[0],
  );
  assert.equal(early.t, 'offer');
  const two = await make();
  const commit = await lib.session.receive(two.admin, two.made.out[0], NOW);
  const offer = commit.out[0];
  const revealed = await lib.session.receive(two.made.session, offer, NOW);
  const hello = revealed.out[0];
  const grind = retype(hello, (record) => ({
    ...record,
    nonce: 'AAAAAAAAAAAAAAAAAAAAAA',
  }));
  const bad = await lib.session.receive(commit.session, grind, NOW);
  assert.equal(bad.error, 'pairing/commit');
  const three = await make();
  const skipped = await lib.session.receive(three.admin, hello, NOW);
  assert.equal(skipped.error, 'pairing/order');
  const ok = await lib.session.receive(commit.session, hello, NOW);
  assert.equal(ok.session.status, 'joined');
});

test('A lost add or a failed write leaves no admission', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b } = w.devices;
  const first = await start(ctx, 'qr', state, a, b);
  await finish(ctx, first);
  const lost = async () => {
    throw Object.assign(new Error('lost'), { code: 'entry/prior' });
  };
  const stale = await lib.session.admit(first.a.session, {
    add: lost,
    now: NOW,
  });
  assert.equal(stale.error, 'entry/prior');
  assert.equal(stale.session.status, 'failed');
  assert.equal(stale.admitted, undefined);
  assert.deepEqual(
    stale.out.map((text) => parse(text).t),
    ['cancel'],
  );
  const second = await start(ctx, 'qr', state, a, b);
  await finish(ctx, second);
  const kinds = [];
  const spy = async (args) => {
    kinds.push(args.device.kind);
    const pop = { ...args, device: { ...args.device, kind: 'storage' } };
    return ctx.account.add(pop);
  };
  const forged = await lib.session.admit(second.a.session, {
    add: spy,
    now: NOW,
  });
  assert.deepEqual(kinds, ['full']);
  assert.equal(forged.error, 'account/pop');
  assert.equal(forged.admitted, undefined);
  const entry = lib.list.deviceOf(ctx.account.state(), b.deviceId);
  assert.equal(entry, null);
});

test('Malformed and oversize messages fail closed', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b } = w.devices;
  const invite = inviteFor(ctx, 'qr', state, a);
  const target = lib.invite.parseInvitation(
    lib.invite.encodeInvitation(invite),
  );
  const made = await joinOf(ctx, target, b);
  const hello = made.out[0];
  const { VERSION } = lib.pairing;
  const cases = [
    ['pairing/message', 7],
    ['canonical/oversize', 'x'.repeat(lib.pairing.MESSAGE_MAX + 1)],
    ['canonical/syntax', '{nope'],
    ['pairing/shape', `{"t":"nope","v":${VERSION},"id":"${invite.id}"}`],
    ['pairing/version', retype(hello, (r) => ({ ...r, v: VERSION - 1 }))],
    ['pairing/version', retype(hello, (r) => ({ ...r, v: VERSION + 1 }))],
    ['pairing/shape', retype(hello, (r) => ({ ...r, extra: 1 }))],
    [
      'pairing/id',
      retype(hello, (r) => ({ ...r, id: 'AAAAAAAAAAAAAAAAAAAAAA' })),
    ],
    ['pairing/method', retype(hello, (r) => ({ ...r, method: 'link' }))],
    ['pairing/policy', retype(hello, (r) => ({ ...r, policy: 'x' }))],
    ['pairing/eph', retype(hello, (r) => ({ ...r, eph: 'AA' }))],
    ['pairing/type', retype(hello, (r) => ({ ...r, t: 'offer' }))],
  ];
  for (const [code, text] of cases) {
    const admin = await adminOf(ctx, invite, state, a);
    const result = await lib.session.receive(admin, text, NOW);
    assert.equal(result.session.status, 'failed', code);
    assert.ok(result.error, code);
  }
  const admin = await adminOf(ctx, invite, state, a);
  const head = `{"ct":"AA","id":"${invite.id}","n":0,"t":"sealed"`;
  const sealed = `${head},"v":${VERSION}}`;
  const early = await lib.session.receive(admin, sealed, NOW);
  assert.equal(early.error, 'pairing/state');
});

test('The admission names only the place of the add', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b } = w.devices;
  const run = await flow(ctx, 'qr', state, a, b);
  const { head, seq } = ctx.account.state();
  const { eventId } = run.done.admitted;
  assert.deepEqual(run.b.session.admitted, { eventId, head, seq });
  const isSealed = ({ text }) => parse(text).t === 'sealed';
  const fromAdmin = run.r.log.filter(
    (entry) => entry.from === 'a' && isSealed(entry),
  );
  assert.equal(fromAdmin.length, 4);
  const { encAB } = run.a.session.keys;
  const last = parse(fromAdmin.at(-1).text);
  const plain = await lib.pairKeys.openInner(encAB, last, 'AB');
  const inner = parse(new TextDecoder().decode(plain));
  const names = ['admission', 'eventId', 'head', 'seq', 't', 'user'];
  assert.deepEqual(Object.keys(inner).toSorted(), names);
  const one = await start(ctx, 'qr', state, a, b);
  await finish(ctx, one);
  const forge = async (change) => {
    const { session } = one.a;
    const message = {
      t: 'admitted',
      admission: session.terms.admission,
      user: session.user,
      eventId,
      head,
      seq,
      ...change,
    };
    const sealed = await lib.pairKeys.sealInner(
      session.keys.encAB,
      session.id,
      'AB',
      session.sendN,
      message,
    );
    return lib.canonical.canonicalText(sealed);
  };
  const cases = [
    ['pairing/shape', { texts: [w.genesis.text] }],
    ['pairing/admission', { admission: 'AAAAAAAAAAAAAAAAAAAAAA' }],
    ['pairing/user', { user: b.deviceId }],
    ['pairing/event', { eventId: 'x' }],
    ['pairing/event', { head: 7 }],
    ['pairing/event', { seq: 1 }],
  ];
  for (const [code, change] of cases) {
    const text = await forge(change);
    const result = await lib.session.receive(one.b.session, text, NOW);
    assert.equal(result.error, code, code);
    assert.equal(result.session.admitted, null);
  }
  const text = await forge({});
  const result = await lib.session.receive(one.b.session, text, NOW);
  assert.deepEqual(result.session.admitted, { eventId, head, seq });
});

test('A known device cannot be paired again', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b } = w.devices;
  await flow(ctx, 'qr', state, a, b);
  const current = ctx.account.state();
  const invite = inviteFor(ctx, 'qr', current, a);
  const admin = await adminOf(ctx, invite, current, a);
  const target = lib.invite.parseInvitation(
    lib.invite.encodeInvitation(invite),
  );
  const made = await joinOf(ctx, target, b);
  const result = await lib.session.receive(admin, made.out[0], NOW);
  assert.equal(result.error, 'pairing/device');
  const self = await lib.session.receive(
    await adminOf(ctx, invite, current, a),
    (await joinOf(ctx, target, a)).out[0],
    NOW,
  );
  assert.equal(self.error, 'pairing/self');
  assert.equal(swapped(ctx, 'a'), a);
});
