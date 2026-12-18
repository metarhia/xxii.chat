'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { stubProperty } = require('./fakes.js');

test('closing QR scan stops a camera granted after closing', async (t) => {
  const { startScan } = await import('../application/static/pairing-scan.js');
  const pending = Promise.withResolvers();
  const globals = [
    [navigator, 'mediaDevices', { getUserMedia: () => pending.promise }],
    [globalThis, 'BarcodeDetector', class BarcodeDetector {}],
  ];
  for (const [owner, key, value] of globals) {
    stubProperty(t, owner, key, value);
  }
  const abort = new AbortController();
  const video = { srcObject: null, play: () => assert.fail('camera opened') };
  const scanning = startScan(video, assert.fail, abort.signal);
  abort.abort();
  let stopped = 0;
  pending.resolve({ getTracks: () => [{ stop: () => stopped++ }] });
  await assert.rejects(scanning, { name: 'AbortError' });
  assert.equal(stopped, 1);
  assert.equal(video.srcObject, null);
});

const build = require('./fixtures/multi-device/pairing-build.js');

const { NOW } = build;
const { setup, inviteFor, adminOf, joinOf, start, finish, admit } = build;

const listOf = (ctx) => ({
  texts: ctx.account.texts(),
  periods: ctx.account.periods(),
  user: ctx.w.genesis.userId,
});

const checkOf = (ctx, device, admin, extra = {}) =>
  ctx.lib.session.checkAdmission({
    ...listOf(ctx),
    descriptor: device.record,
    kind: 'full',
    admin: admin.deviceId,
    ...extra,
  });

const flow = async (ctx, method, state, admin, device) => {
  const run = await start(ctx, method, state, admin, device);
  const { a, b } = run;
  const sas = a.session.keys.sas;
  assert.equal(a.session.status, 'authenticated');
  assert.equal(b.session.status, 'authenticated');
  assert.equal(b.session.keys.sas, sas);
  const isSas = !ctx.lib.invite.isSecretMethod(method);
  await finish(ctx, run, isSas ? sas : undefined);
  assert.equal(a.session.status, 'confirmed');
  assert.equal(b.session.status, 'confirmed');
  const done = await admit(ctx, run);
  return { ...run, done };
};

test('A QR invitation admits a second device', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b } = w.devices;
  const run = await flow(ctx, 'qr', state, a, b);
  assert.equal(run.a.session.status, 'admitted');
  assert.equal(run.b.session.status, 'admitted');
  assert.deepEqual(run.a.seen, []);
  assert.deepEqual(run.b.seen, []);
  const result = run.b.session.admitted;
  const { head, seq } = ctx.account.state();
  const { eventId } = run.done.admitted;
  assert.deepEqual(result, { eventId, head, seq });
  const checked = await checkOf(ctx, b, a, { result });
  assert.equal(checked.eventId, eventId);
  assert.equal(checked.state.userId, w.genesis.userId);
  const entry = lib.list.deviceOf(checked.state, b.deviceId);
  assert.equal(entry.kind, 'full');
  assert.equal(entry.removed, 0);
  assert.equal(entry.enc, b.body.enc);
  const sync = lib.session.advance(run.b.session, 'synchronizing');
  const ready = lib.session.advance(sync, 'ready');
  assert.equal(ready.status, 'ready');
  const bad = () => lib.session.advance(run.b.session, 'ready');
  assert.throws(bad, { code: 'pairing/state' });
});

test('A fingerprint pairing accepts the full device fingerprint', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b } = w.devices;
  const run = await start(ctx, 'fingerprint', state, a, b);
  const { r } = run;
  const bad = await lib.session.approve(
    run.b.session,
    {
      rev: 1,
      fingerprint: a.deviceId.replace(/^./, '0'),
    },
    NOW,
  );
  assert.equal(bad.session.error, 'pairing/sas');
  const entry = (side, id) => ({ rev: 1, fingerprint: id });
  const pb = await lib.session.approve(
    run.b.session,
    entry(b, a.deviceId),
    NOW,
  );
  run.b.session = pb.session;
  r.sendB(pb.out);
  const pa = await lib.session.approve(
    run.a.session,
    entry(a, b.deviceId),
    NOW,
  );
  run.a.session = pa.session;
  r.sendA(pa.out);
  await r.pump();
  const done = await admit(ctx, run);
  assert.equal(done.session.status, 'admitted');
  assert.equal(run.b.session.status, 'admitted');
});

test('A non-admin device only forwards a pending request', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b, c } = w.devices;
  await flow(ctx, 'qr', state, a, b);
  const current = ctx.account.state();
  const refused = adminOf(ctx, inviteFor(ctx, 'qr', current, b), current, b);
  await assert.rejects(refused, { code: 'pairing/not-admin' });
  const invite = inviteFor(ctx, 'qr', current, a);
  const target = lib.invite.parseInvitation(
    lib.invite.encodeInvitation(invite),
  );
  const made = await joinOf(ctx, target, c);
  const request = await lib.forward.createRequest({
    invite,
    first: made.out[0],
    via: b.deviceId,
    signPrivate: b.keys.signPrivate,
    admin: a.body,
    now: NOW,
  });
  assert.ok(!request.includes(invite.secret));
  const opened = await lib.forward.openRequest({
    text: request,
    state: current,
    encKeys: a.keys.encKeys,
    descriptor: a.record,
    signPrivate: a.keys.signPrivate,
    now: NOW,
  });
  assert.equal(opened.via, b.deviceId);
  const r = build.relay(
    lib,
    build.side(a, opened.session),
    build.side(c, made.session),
  );
  r.sendA(opened.out);
  await r.pump();
  const run = { r, a: r.a, b: r.b, add: ctx.account.add };
  await finish(ctx, run);
  const done = await admit(ctx, run);
  assert.equal(done.session.status, 'admitted');
  const result = r.b.session.admitted;
  const checked = await checkOf(ctx, c, a, { result });
  assert.equal(checked.state.admin, a.deviceId);
  const relayed = checkOf(ctx, c, b, { result });
  await assert.rejects(relayed, { code: 'pairing/event' });
  const stranger = await lib.forward
    .openRequest({
      text: request,
      state,
      encKeys: a.keys.encKeys,
      descriptor: a.record,
      signPrivate: a.keys.signPrivate,
      now: NOW,
    })
    .catch((error) => error.code);
  assert.equal(stranger, 'forward/via');
});

test('A joining device checks its admission on the node', async () => {
  const ctx = await setup();
  const { w, state } = ctx;
  const { a, b, c } = w.devices;
  const run = await flow(ctx, 'code', state, a, b);
  const result = run.b.session.admitted;
  await checkOf(ctx, b, a);
  await checkOf(ctx, b, a, { result });
  const renamed = { ...b.record, name: 'Other name' };
  const cases = [
    ['pairing/user', { user: c.deviceId }],
    ['pairing/not-admitted', { descriptor: c.record }],
    ['pairing/descriptor', { descriptor: renamed }],
    ['pairing/terms', { kind: 'storage' }],
    ['pairing/event', { admin: c.deviceId }],
    ['pairing/event', { result: { ...result, eventId: state.head } }],
    ['pairing/head', { result: { ...result, seq: result.seq - 1 } }],
    ['pairing/head', { result: { ...result, seq: result.seq + 1 } }],
  ];
  for (const [code, extra] of cases) {
    await assert.rejects(checkOf(ctx, b, a, extra), { code }, code);
  }
  const early = ctx.lib.session.checkAdmission({
    texts: [w.genesis.text],
    periods: [1],
    user: w.genesis.userId,
    descriptor: b.record,
    kind: 'full',
    admin: a.deviceId,
  });
  await assert.rejects(early, { code: 'pairing/not-admitted' });
});

test('The admin revising terms restarts the confirmations', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b } = w.devices;
  const run = await start(ctx, 'qr', state, a, b);
  const { r } = run;
  const pb = await lib.session.approve(run.b.session, { rev: 1 }, NOW);
  run.b.session = pb.session;
  r.sendB(pb.out);
  await r.pump();
  const changed = await lib.session.setTerms(
    run.a.session,
    { kind: 'storage' },
    NOW,
  );
  run.a.session = changed.session;
  r.sendA(changed.out);
  await r.pump();
  assert.equal(run.a.session.rev, 2);
  assert.equal(run.b.session.rev, 2);
  assert.equal(run.b.session.status, 'authenticated');
  const stale = await lib.session.approve(run.a.session, { rev: 1 }, NOW);
  assert.equal(stale.session.error, 'pairing/stale-rev');
  await finish(ctx, run);
  await admit(ctx, run);
  const entry = lib.list.deviceOf(ctx.account.state(), b.deviceId);
  assert.equal(entry.kind, 'storage');
  await checkOf(ctx, b, a, { kind: 'storage' });
  const full = checkOf(ctx, b, a);
  await assert.rejects(full, { code: 'pairing/terms' });
});

test('The checked-in fixture matches the implementation', async () => {
  const { vectors } = require('./fixtures/multi-device/generate-pairing.js');
  const fixture = require('./fixtures/multi-device/pairing.json');
  const lib = await build.load();
  const made = await vectors(lib, fixture.genesis);
  const fresh = JSON.parse(JSON.stringify(made));
  assert.deepEqual(fresh, fixture);
  const { canonical, pairKeys } = lib;
  for (const run of [fixture.secret, fixture.sas]) {
    const sealed = run.messages.filter(({ text }) =>
      text.includes('"t":"sealed"'),
    );
    assert.ok(sealed.length >= 2);
    for (const { from, text } of sealed) {
      const record = JSON.parse(text);
      const name = from === 'a' ? 'encAB' : 'encBA';
      const key = canonical.unb64u(run[name]);
      const direction = from === 'a' ? 'AB' : 'BA';
      const plain = await pairKeys.openInner(key, record, direction);
      const inner = JSON.parse(new TextDecoder().decode(plain));
      assert.equal(inner.t, 'proof');
    }
  }
  assert.notEqual(fixture.secret.sas, fixture.sas.sas);
  assert.match(fixture.sas.sas, /^\d{4} \d{4}$/);
});
