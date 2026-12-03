'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

test('closing QR scan stops a camera granted after closing', async (t) => {
  const { startScan } = await import('../application/static/pairing-scan.js');
  const pending = Promise.withResolvers();
  const globals = [
    [navigator, 'mediaDevices', { getUserMedia: () => pending.promise }],
    [globalThis, 'BarcodeDetector', class BarcodeDetector {}],
  ];
  for (const [owner, key, value] of globals) {
    const saved = Object.getOwnPropertyDescriptor(owner, key);
    Object.defineProperty(owner, key, { value, configurable: true });
    t.after(() => {
      if (saved) Object.defineProperty(owner, key, saved);
      else Reflect.deleteProperty(owner, key);
    });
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

const { NOW, ORIGIN } = build;
const { setup, inviteFor, adminOf, joinOf, start, finish, admit } = build;

const flow = async (ctx, method, state, admin, device, events) => {
  const run = await start(ctx, method, state, admin, device, events);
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
  const run = await flow(ctx, 'qr', state, a, b, []);
  assert.equal(run.a.session.status, 'admitted');
  assert.equal(run.b.session.status, 'admitted');
  assert.deepEqual(run.a.seen, []);
  assert.deepEqual(run.b.seen, []);
  const admitted = run.b.session.admitted;
  assert.equal(admitted.userId, w.genesis.userId);
  const entry = admitted.state.devices.get(b.deviceId);
  assert.deepEqual(entry.perms, lib.records.INTERACTIVE_PERMS);
  assert.equal(entry.history, 'full');
  assert.equal(admitted.state.head, run.done.admission.state.head);
  assert.equal(admitted.events.length, 1);
  const replay = await lib.membership.replay(w.genesis.text, admitted.events);
  assert.equal(replay.state.head, admitted.state.head);
  const sync = lib.session.advance(run.b.session, 'synchronizing');
  const ready = lib.session.advance(sync, 'ready');
  assert.equal(ready.status, 'ready');
  const bad = () => lib.session.advance(run.b.session, 'ready');
  assert.throws(bad, { code: 'pairing/state' });
});

test('A link invitation uses the same state machine', async () => {
  const ctx = await setup();
  const { w, state } = ctx;
  const { a, b } = w.devices;
  const run = await flow(ctx, 'link', state, a, b, []);
  assert.equal(run.b.session.status, 'admitted');
  assert.equal(run.b.session.method, 'link');
  const review = ctx.lib.session.review(run.a.session);
  assert.equal(review.peer.deviceId, b.deviceId);
  assert.equal(review.peer.fingerprint.length, 4);
});

test('A numeric code relies on the compared verification string', async () => {
  const ctx = await setup();
  const { w, state } = ctx;
  const { a, b } = w.devices;
  const run = await flow(ctx, 'code', state, a, b, []);
  assert.equal(run.a.session.mode, 'sas');
  assert.equal(run.b.session.status, 'admitted');
});

test('A fingerprint pairing accepts the full device fingerprint', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b } = w.devices;
  const run = await start(ctx, 'fingerprint', state, a, b, []);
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

test('A joined device admits a third device', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b, c } = w.devices;
  const first = await flow(ctx, 'qr', state, a, b, []);
  const { admission } = first.done;
  const events = [admission.text];
  const second = await flow(ctx, 'qr', admission.state, a, c, events);
  assert.equal(second.b.session.status, 'admitted');
  const { admitted } = second.b.session;
  assert.equal(admitted.events.length, 2);
  assert.equal(admitted.state.devices.size, 3);
  assert.ok(admitted.state.devices.has(b.deviceId));
  assert.equal(lib.membership.stateSummary(admitted.state).seq, 2);
});

test('A non-admin device only forwards a pending request', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b, c } = w.devices;
  const first = await flow(ctx, 'qr', state, a, b, []);
  const { admission } = first.done;
  const current = admission.state;
  const events = [admission.text];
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
  const run = {
    r,
    a: r.a,
    b: r.b,
    current: async () => ({ state: current, ...build.chainOf(w, events) }),
  };
  await finish(ctx, run);
  const done = await admit(ctx, run);
  assert.equal(done.session.status, 'admitted');
  assert.equal(r.b.session.admitted.state.admin, a.deviceId);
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

test('A committed result is retransmitted to the same device', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b, c } = w.devices;
  const first = await flow(ctx, 'code', state, a, b, []);
  const { completion } = first.done;
  const again = async (device) => {
    const invite = inviteFor(ctx, 'code', state, a, { id: first.invite.id });
    const session = await adminOf(ctx, invite, state, a, { completion });
    const target = lib.invite.codeTarget({ origin: ORIGIN });
    const made = await joinOf(ctx, target, device, {
      id: invite.id,
      resume: { user: state.userId },
    });
    const r = build.relay(
      lib,
      build.side(a, session),
      build.side(device, made.session),
    );
    r.sendB(made.out);
    await r.pump();
    return r;
  };
  const r = await again(b);
  assert.equal(r.b.session.status, 'admitted');
  assert.deepEqual(
    r.b.session.admitted.events,
    first.b.session.admitted.events,
  );
  const other = await again(c);
  assert.equal(other.a.session.status, 'failed');
  assert.equal(other.a.session.error, 'pairing/device');
  assert.notEqual(other.b.session.status, 'admitted');
});

test('The admin revising terms restarts the confirmations', async () => {
  const ctx = await setup();
  const { lib, w, state } = ctx;
  const { a, b } = w.devices;
  const run = await start(ctx, 'qr', state, a, b, []);
  const { r } = run;
  const pb = await lib.session.approve(run.b.session, { rev: 1 }, NOW);
  run.b.session = pb.session;
  r.sendB(pb.out);
  await r.pump();
  const changed = await lib.session.setTerms(
    run.a.session,
    { perms: ['relay'], history: 'none' },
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
  const done = await admit(ctx, run);
  const entry = done.admission.state.devices.get(b.deviceId);
  assert.deepEqual(entry.perms, ['relay']);
  assert.equal(entry.history, 'none');
});

test('The checked-in fixture matches the implementation', async () => {
  const { vectors } = require('./fixtures/multi-device/generate-pairing.js');
  const fixture = require('./fixtures/multi-device/pairing.json');
  const lib = await build.load();
  const fresh = JSON.parse(JSON.stringify(await vectors(lib)));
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
