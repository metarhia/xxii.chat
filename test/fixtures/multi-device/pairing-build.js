'use strict';

const build = require('./account-build.js');

const STATIC = '../../../application/static/';
const NOW = 1700000100000;
const ORIGIN = 'https://chat.example';

const load = async () => {
  const lib = await build.load();
  lib.records = await import(`${STATIC}identity-records.js`);
  lib.invite = await import(`${STATIC}pairing-invitation.js`);
  lib.pairing = await import(`${STATIC}pairing.js`);
  lib.pairKeys = await import(`${STATIC}pairing-keys.js`);
  lib.session = await import(`${STATIC}pairing-session.js`);
  lib.forward = await import(`${STATIC}pairing-forward.js`);
  return lib;
};

const idOf = async (lib, label) =>
  lib.canonical.b64u((await build.seedOf(lib, label)).slice(0, 16));

const signed = async (lib, device) => {
  const { descriptor, keys } = device;
  const record = await lib.records.signDescriptor(descriptor, keys.signPrivate);
  return { ...device, record, body: descriptor };
};

const world = async (lib) => {
  const user = await build.createUser(lib, 'pair');
  const devices = { a: await signed(lib, user.devices.a) };
  for (const label of ['b', 'c', 'd']) {
    const name = `Pair ${label}`;
    const device = await build.deviceOf(lib, `pair-${label}`, name);
    devices[label] = await signed(lib, device);
  }
  const [text] = user.texts();
  const genesis = { text, userId: user.userId };
  return { user, devices, genesis };
};

const accountOf = (lib, w) => {
  const { user } = w;
  const texts = user.texts();
  const periods = user.periods();
  let state = user.state();
  const admin = w.devices.a;
  const add = async ({ device, pop }) => {
    const made = await lib.list.createAdd({
      state,
      issuer: admin.deviceId,
      signPrivate: admin.keys.signPrivate,
      device,
      pop,
      seed: user.seed(),
    });
    texts.push(made.text);
    periods.push(periods.at(-1) + 1);
    state = made.state;
    const { head, seq } = state;
    return { eventId: made.eventId, head, seq };
  };
  return {
    add,
    state: () => state,
    texts: () => texts.slice(),
    periods: () => periods.slice(),
  };
};

const side = (device, session) => ({ device, session, seen: [] });

const relay = (lib, a, b, now = NOW) => {
  const r = { a, b, toA: [], toB: [], log: [], tamper: null };
  const route = (from, texts) => {
    const queue = from === 'a' ? r.toB : r.toA;
    for (const text of texts) {
      const out = r.tamper ? r.tamper(from, text) : text;
      r.log.push({ from, text });
      if (out !== null) queue.push(out);
    }
  };
  r.sendA = (texts) => route('a', texts);
  r.sendB = (texts) => route('b', texts);
  r.step = async (target, text, from) => {
    const result = await lib.session.receive(target.session, text, now);
    target.session = result.session;
    if (result.error) target.seen.push(result.error);
    route(from, result.out);
  };
  r.pump = async () => {
    while (r.toA.length > 0 || r.toB.length > 0) {
      if (r.toB.length > 0) await r.step(r.b, r.toB.shift(), 'b');
      if (r.toA.length > 0) await r.step(r.a, r.toA.shift(), 'a');
    }
  };
  return r;
};

const setup = async () => {
  const lib = await load();
  const w = await world(lib);
  const account = accountOf(lib, w);
  return { lib, w, account, state: account.state() };
};

const inviteFor = (ctx, method, state, admin, extra = {}) =>
  ctx.lib.invite.createInvitation({
    method,
    user: state.userId,
    admin: admin.deviceId,
    head: state.head,
    origin: ORIGIN,
    now: NOW,
    ...extra,
  });

const adminOf = (ctx, invite, state, admin, extra = {}) =>
  ctx.lib.session.createAdminSession({
    invite,
    state,
    descriptor: admin.record,
    signPrivate: admin.keys.signPrivate,
    now: NOW,
    ...extra,
  });

const joinOf = (ctx, target, device, extra = {}) =>
  ctx.lib.session.createJoinSession({
    target,
    descriptor: device.record,
    signPrivate: device.keys.signPrivate,
    encKeys: device.keys.encKeys,
    now: NOW,
    ...extra,
  });

const start = async (ctx, method, state, admin, device) => {
  const { lib } = ctx;
  const invite = inviteFor(ctx, method, state, admin);
  const session = await adminOf(ctx, invite, state, admin);
  const isSecret = lib.invite.isSecretMethod(method);
  const target = isSecret
    ? lib.invite.parseInvitation(lib.invite.encodeInvitation(invite), NOW)
    : lib.invite.codeTarget({ origin: ORIGIN, method });
  const options = isSecret ? {} : { id: invite.id };
  const made = await joinOf(ctx, target, device, options);
  const a = side(admin, session);
  const b = side(device, made.session);
  const r = relay(lib, a, b);
  r.sendB(made.out);
  await r.pump();
  return { r, a, b, invite, add: ctx.account.add };
};

const finish = async (ctx, run, sas) => {
  const { lib } = ctx;
  const { r, a, b } = run;
  const entry = (rev) => ({ rev, sas });
  const b1 = await lib.session.approve(b.session, entry(b.session.rev), NOW);
  b.session = b1.session;
  r.sendB(b1.out);
  await r.pump();
  const a1 = await lib.session.approve(a.session, entry(a.session.rev), NOW);
  a.session = a1.session;
  r.sendA(a1.out);
  await r.pump();
  return r;
};

const admit = async (ctx, run) => {
  const { lib } = ctx;
  const { r, a } = run;
  const add = run.add ?? ctx.account.add;
  const done = await lib.session.admit(a.session, { add, now: NOW });
  a.session = done.session;
  r.sendA(done.out);
  await r.pump();
  return done;
};

module.exports = {
  ...build,
  NOW,
  ORIGIN,
  load,
  idOf,
  signed,
  world,
  accountOf,
  side,
  relay,
  setup,
  inviteFor,
  adminOf,
  joinOf,
  start,
  finish,
  admit,
};
