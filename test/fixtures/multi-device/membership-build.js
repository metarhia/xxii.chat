'use strict';

const STATIC = '../../../application/static/';
const created = 1700000000000;
const INTERACTIVE = [
  'read-direct',
  'read-personal',
  'receive-call',
  'relay',
  'send-message',
  'store-ciphertext',
  'write-personal',
];

const load = async () => ({
  canonical: await import(STATIC + 'canonical.js'),
  suite: await import(STATIC + 'suite.js'),
  hpke: await import(STATIC + 'hpke.js'),
  records: await import(STATIC + 'identity-records.js'),
  membership: await import(STATIC + 'membership.js'),
  keys: await import(STATIC + 'recovery-keys.js'),
  permissions: await import(STATIC + 'permissions.js'),
});

const addStore = async (lib) => {
  lib.store = await import(STATIC + 'membership-store.js');
  return lib;
};

const addTransfer = async (lib) => {
  lib.transfer = await import(STATIC + 'admin-transfer.js');
  return lib;
};

const addRecovery = async (lib) => {
  lib.recovery = await import(STATIC + 'recovery.js');
  return lib;
};

const seedOf = (lib, label) =>
  lib.suite.sha256(lib.canonical.utf8('xxii-md-v1/test-seed/' + label));

const idOf = async (lib, label) =>
  lib.canonical.b64u((await seedOf(lib, label)).slice(0, 16));

const keysOf = async (lib, label) => {
  const { suite } = lib;
  const signSeed = await seedOf(lib, label + '-sign');
  const encSeed = await seedOf(lib, label + '-enc');
  const signPkcs8 = suite.seedToPkcs8('ed25519', signSeed);
  const encPkcs8 = suite.seedToPkcs8('x25519', encSeed);
  const encPrivate = await suite.importPrivate('x25519', encPkcs8);
  const encPublic = await suite.publicOf('x25519', encPkcs8);
  return {
    signPrivate: await suite.importPrivate('ed25519', signPkcs8),
    signPublic: await suite.publicOf('ed25519', signPkcs8),
    encPrivate,
    encPublic,
    encKeys: { privateKey: encPrivate, publicKey: encPublic },
  };
};

const deviceOf = async (lib, label, name, kind = 'desktop') => {
  const keys = await keysOf(lib, label);
  const body = await lib.records.describeDevice({ ...keys, name, kind });
  const record = await lib.records.signDescriptor(body, keys.signPrivate);
  return { keys, body, record, deviceId: body.deviceId, label };
};

const recoveryOf = async (lib, label) => {
  const secret = (await seedOf(lib, label)).slice(0, 32);
  return { secret, keys: await lib.keys.deriveKeys(secret) };
};

const world = async (lib) => {
  const devices = {
    a: await deviceOf(lib, 'device-a', 'Laptop'),
    b: await deviceOf(lib, 'device-b', 'Phone', 'mobile'),
    c: await deviceOf(lib, 'device-c', 'Home server', 'server'),
    n: await deviceOf(lib, 'device-n', 'Replacement', 'desktop'),
  };
  const r1 = await recoveryOf(lib, 'recovery-secret-1');
  const r2 = await recoveryOf(lib, 'recovery-secret-2');
  const { a } = devices;
  const registration = lib.keys.registrationOf(r1.keys);
  const nonce = (await seedOf(lib, 'genesis-nonce')).slice(0, 16);
  const genesis = await lib.records.createGenesis({
    device: a.body,
    signPrivate: a.keys.signPrivate,
    recovery: registration,
    created,
    nonce,
  });
  return { devices, r1, r2, genesis };
};

const admitStep = async (lib, w, state, admin, target, perms, history, n) => {
  const admission = await idOf(lib, 'admission-' + target.label);
  const pop = await lib.membership.signAdmitPop(
    target.keys.signPrivate,
    state,
    admission,
    target.deviceId,
  );
  const answerEnc = (challenge, binding) =>
    lib.records.answerEnc(target.keys.encKeys, binding, challenge);
  return lib.membership.createAdmit({
    state,
    issuer: admin.deviceId,
    signPrivate: admin.keys.signPrivate,
    device: target.record,
    perms,
    history,
    pop,
    answerEnc,
    admission,
    time: created + n,
  });
};

const transferStep = async (lib, state, from, to, n) => {
  const transfer = await idOf(lib, 'transfer-' + to.label);
  const offer = lib.membership.offerTransfer(state, to.deviceId, transfer);
  const accept = await lib.membership.signAccept(to.keys.signPrivate, offer);
  return lib.membership.createTransfer({
    state,
    issuer: from.deviceId,
    signPrivate: from.keys.signPrivate,
    transfer,
    to: to.deviceId,
    accept,
    time: created + n,
  });
};

const chain = async (lib) => {
  const w = await world(lib);
  const { a, b, c } = w.devices;
  const { membership } = lib;
  const events = [];
  const states = [];
  let state = (await membership.readStart(w.genesis.text)).state;
  const push = (step) => {
    events.push(step.text);
    states.push(step.state);
    state = step.state;
  };
  const common = (who, n) => ({
    state,
    issuer: who.deviceId,
    signPrivate: who.keys.signPrivate,
    time: created + n,
  });
  push(
    await admitStep(
      lib,
      w,
      state,
      a,
      b,
      lib.records.INTERACTIVE_PERMS,
      'full',
      1,
    ),
  );
  push(await admitStep(lib, w, state, a, c, ['store-ciphertext'], 'none', 2));
  push(
    await membership.createPermissions({
      ...common(a, 3),
      device: c.deviceId,
      perms: ['relay'],
    }),
  );
  const reduced = lib.records.INTERACTIVE_PERMS.filter(
    (perm) => perm !== 'read-direct',
  );
  push(
    await membership.createPermissions({
      ...common(a, 4),
      device: b.deviceId,
      perms: reduced,
    }),
  );
  push(await transferStep(lib, state, a, b, 5));
  push(
    await membership.createRotateRecovery({
      ...common(b, 6),
      recovery: lib.keys.payloadOf(w.r2.keys),
    }),
  );
  push(
    await membership.createCheckpoint({
      ...common(b, 7),
      scope: 'personal',
      epoch: state.epoch,
      count: 4,
      root: '00'.repeat(32),
    }),
  );
  push(
    await membership.createRevoke({
      ...common(b, 8),
      device: c.deviceId,
      reason: 'retired',
    }),
  );
  return { w, events, states, state };
};

const recoverStep = async (lib, w, state, options = {}) => {
  const { keep = [], gen = state.gen + 1, signer = w.r2, n = 20 } = options;
  const { recovery, perms = lib.records.INTERACTIVE_PERMS } = options;
  const n1 = w.devices.n;
  return lib.recovery.createRecover({
    state,
    gen,
    keys: signer.keys,
    device: {
      record: n1.record,
      signPrivate: n1.keys.signPrivate,
      encKeys: n1.keys.encKeys,
    },
    perms,
    keep,
    recovery: recovery ?? lib.keys.payloadOf(w.r1.keys),
    epoch: options.epoch,
    time: created + n,
  });
};

const faulty = (inner) => {
  const control = { writes: 0, failAt: -1, after: false, failed: false };
  const hit = () => {
    control.writes++;
    return control.writes === control.failAt;
  };
  const wrap =
    (name) =>
    async (...args) => {
      const isHit = hit();
      if (isHit && !control.after) {
        control.failed = true;
        throw new Error('injected failure');
      }
      const result = await inner[name](...args);
      if (isHit) {
        control.failed = true;
        throw new Error('injected failure');
      }
      return result;
    };
  const backend = {
    read: (key) => inner.read(key),
    event: (index) => inner.event(index),
    appendEvent: wrap('appendEvent'),
    swap: wrap('swap'),
  };
  return { backend, control };
};

module.exports = {
  addTransfer,
  faulty,
  addStore,
  addRecovery,
  recoverStep,
  STATIC,
  INTERACTIVE,
  created,
  load,
  seedOf,
  idOf,
  keysOf,
  deviceOf,
  recoveryOf,
  world,
  admitStep,
  transferStep,
  chain,
};
