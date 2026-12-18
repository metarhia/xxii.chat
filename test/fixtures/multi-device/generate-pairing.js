'use strict';

// Vectors of pairing wire v2: the offer has no gen and seq, the hello has
// no resume, the terms are { kind, admission }, the device pop signs the
// whole descriptor, and the admission names only the place of the add. The
// keys, nonces and secrets come from fixed seeds; the genesis seals K(0)
// with random HPKE keys, so a check replays the genesis kept in the file.
// Run this file to write pairing.json again after a deliberate change of
// the pairing format; it makes a new genesis.

const fs = require('node:fs');
const path = require('node:path');
const build = require('./pairing-build.js');

const ephOf = async (lib, label) => {
  const seed = await build.seedOf(lib, label);
  const pkcs8 = lib.suite.seedToPkcs8('x25519', seed);
  return {
    privateKey: await lib.suite.importPrivate('x25519', pkcs8),
    publicKey: await lib.suite.publicOf('x25519', pkcs8),
  };
};

const runOf = async (lib, w, state, method) => {
  const { a, b } = w.devices;
  const { canonical } = lib;
  const id = await build.idOf(lib, `pair-invite-${method}`);
  const secret = await build.seedOf(lib, 'pair-secret');
  const invite = lib.invite.createInvitation({
    method,
    user: state.userId,
    admin: a.deviceId,
    head: state.head,
    origin: build.ORIGIN,
    now: build.NOW,
    id,
    random: () => secret.slice(0, 16),
  });
  const admin = await lib.session.createAdminSession({
    invite,
    state,
    descriptor: a.record,
    signPrivate: a.keys.signPrivate,
    now: build.NOW,
    eph: await ephOf(lib, 'pair-eph-a'),
    nonce: (await build.seedOf(lib, 'pair-nonce-a')).slice(0, 16),
  });
  const isSecret = lib.invite.isSecretMethod(method);
  const target = isSecret
    ? lib.invite.parseInvitation(lib.invite.encodeInvitation(invite))
    : lib.invite.codeTarget({ origin: build.ORIGIN, method });
  const made = await lib.session.createJoinSession({
    target,
    id,
    descriptor: b.record,
    signPrivate: b.keys.signPrivate,
    encKeys: b.keys.encKeys,
    now: build.NOW,
    eph: await ephOf(lib, 'pair-eph-b'),
    nonce: (await build.seedOf(lib, 'pair-nonce-b')).slice(0, 16),
  });
  const r = build.relay(lib, build.side(a, admin), build.side(b, made.session));
  r.sendB(made.out);
  await r.pump();
  const { keys } = r.a.session;
  return {
    invite,
    text: isSecret ? lib.invite.encodeInvitation(invite) : null,
    link: isSecret ? lib.invite.invitationLink(invite) : null,
    base: canonical.b64u(r.a.session.base),
    sas: keys.sas,
    macA: canonical.b64u(keys.macA),
    macB: canonical.b64u(keys.macB),
    encAB: canonical.b64u(keys.encAB),
    encBA: canonical.b64u(keys.encBA),
    messages: r.log.slice(0, -1).map(({ from, text }) => ({ from, text })),
    status: [r.a.session.status, r.b.session.status],
    terms: r.b.session.terms === null ? null : r.b.session.rev,
  };
};

const vectors = async (lib, genesis = null) => {
  const w = await build.world(lib);
  const text = genesis ?? w.genesis.text;
  const state = await lib.list.replay([text]);
  const secret = await runOf(lib, w, state, 'qr');
  const sas = await runOf(lib, w, state, 'code');
  return {
    note: 'Test keys only. Ephemeral keys, nonces and secrets are seeded.',
    userId: state.userId,
    genesis: text,
    devices: { admin: w.devices.a.record, join: w.devices.b.record },
    secret: { ...secret, terms: undefined },
    sas: { ...sas, terms: undefined },
  };
};

const main = async () => {
  const lib = await build.load();
  const file = path.join(__dirname, 'pairing.json');
  fs.writeFileSync(file, `${JSON.stringify(await vectors(lib), null, 2)}\n`);
};

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { vectors };
