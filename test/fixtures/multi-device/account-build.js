'use strict';

const STATIC = '../../../application/static/';
const NODE_ADMIN = 'node-admin';

const load = async () => ({
  canonical: await import(`${STATIC}canonical.js`),
  suite: await import(`${STATIC}suite.js`),
  ids: await import(`${STATIC}ids.js`),
  list: await import(`${STATIC}account-list.js`),
  keys: await import(`${STATIC}account-keys.js`),
  recovery: await import(`${STATIC}recovery-keys.js`),
});

const seedOf = (lib, label) =>
  lib.suite.sha256(lib.canonical.utf8(`xxii-md-v1/test-seed/${label}`));

const keysOf = async (lib, label) => {
  const { suite } = lib;
  const signSeed = await seedOf(lib, `${label}-sign`);
  const encSeed = await seedOf(lib, `${label}-enc`);
  const signPkcs8 = suite.seedToPkcs8('ed25519', signSeed);
  const encPkcs8 = suite.seedToPkcs8('x25519', encSeed);
  const encPrivate = await suite.importPrivate('x25519', encPkcs8);
  const encPublic = await suite.publicOf('x25519', encPkcs8);
  return {
    signPrivate: await suite.importPrivate('ed25519', signPkcs8),
    signPublic: await suite.publicOf('ed25519', signPkcs8),
    encKeys: { privateKey: encPrivate, publicKey: encPublic },
  };
};

const deviceOf = async (lib, label, name, kind = 'full') => {
  const { b64u } = lib.canonical;
  const keys = await keysOf(lib, label);
  const deviceId = await lib.ids.deviceIdOf(keys.signPublic);
  const descriptor = {
    v: 1,
    deviceId,
    sign: b64u(keys.signPublic),
    enc: b64u(keys.encKeys.publicKey),
    name,
    kind,
  };
  return { keys, descriptor, deviceId, label, kind };
};

const recoveryOf = async (lib, label) => {
  const secret = await seedOf(lib, label);
  const keys = await lib.recovery.deriveKeys(secret);
  return { secret, keys, payload: lib.recovery.payloadOf(keys) };
};

const createUser = async (lib, tag) => {
  const { list } = lib;
  const first = await deviceOf(lib, `${tag}-a`, `${tag} laptop`);
  let rescue = await recoveryOf(lib, `${tag}-recovery-0`);
  const genesis = await list.createGenesis({
    device: first.descriptor,
    signPrivate: first.keys.signPrivate,
    recovery: rescue.payload,
  });
  const named = { a: first };
  const texts = [genesis.text];
  const periods = [1];
  const seeds = [genesis.seed];
  let { state } = genesis;
  let rotations = 0;

  const adminOf = () => {
    const found = Object.values(named);
    return found.find((device) => device.deviceId === state.admin);
  };

  const signer = () => {
    const admin = adminOf();
    const signPrivate = admin.keys.signPrivate;
    return { state, issuer: admin.deviceId, signPrivate };
  };

  const popOf = (device, action) =>
    list.signPop({
      userId: state.userId,
      device: device.descriptor,
      action,
      signPrivate: device.keys.signPrivate,
    });

  const append = async (made, period) => {
    const applied = await list.applyEvent(state, made.text, period);
    state = applied.state;
    texts.push(made.text);
    periods.push(period);
    if (state.number === seeds.length) seeds.push(made.seed);
    return made.text;
  };

  const seed = () => seeds[state.number];

  const add = async (label, kind = 'full', period = 1) => {
    const name = `${tag} ${label}`;
    const target = await deviceOf(lib, `${tag}-${label}`, name, kind);
    named[label] = target;
    const pop = await popOf(target, 'add');
    const device = target.descriptor;
    const options = { ...signer(), device, pop, seed: seed() };
    await append(await list.createAdd(options), period);
    return target;
  };

  const remove = async (label, period = 1) => {
    const { deviceId } = named[label];
    const options = { ...signer(), deviceId, seed: seed() };
    return append(await list.createRemove(options), period);
  };

  const handOver = async (label, period = 1) => {
    const target = named[label];
    const pop = await popOf(target, 'admin');
    const options = { ...signer(), to: target.deviceId, pop };
    return append(await list.createAdmin(options), period);
  };

  const rotate = async (period = 1) => {
    rotations += 1;
    rescue = await recoveryOf(lib, `${tag}-recovery-${rotations}`);
    const recovery = rescue.payload;
    const options = { ...signer(), recovery, seed: seed() };
    return append(await list.createRecovery(options), period);
  };

  const recover = async (label, keep = [], period = 1) => {
    const target = await deviceOf(lib, `${tag}-${label}`, `${tag} ${label}`);
    const pop = await popOf(target, 'recover');
    const kept = keep.map((name) => named[name].deviceId).toSorted();
    rotations += 1;
    const used = rescue;
    rescue = await recoveryOf(lib, `${tag}-recovery-${rotations}`);
    named[label] = target;
    const made = await list.createRecover({
      state,
      recoveryPrivate: used.keys.sign.privateKey,
      device: target.descriptor,
      pop,
      keep: kept,
      recovery: rescue.payload,
      seed: seed(),
    });
    await append(made, period);
    return target;
  };

  return {
    tag,
    userId: genesis.eventId,
    genesis,
    devices: named,
    texts: () => texts.slice(),
    periods: () => periods.slice(),
    state: () => state,
    seed,
    seedOf: (number) => seeds[number],
    pairOf: (number) => lib.keys.pairOfSeed(seeds[number]),
    recovery: () => rescue,
    add,
    remove,
    handOver,
    rotate,
    recover,
  };
};

const createAdmin = (lib) => createUser(lib, NODE_ADMIN);

const lookupOf = (...users) => {
  const map = new Map(users.map((user) => [user.userId, user]));
  return async (userId) => map.get(userId)?.state() ?? null;
};

const localOf = (user, label) => ({
  userId: user.userId,
  deviceId: user.devices[label].deviceId,
  encKeys: user.devices[label].keys.encKeys,
});

const senderOf = (user, label) => ({
  deviceId: user.devices[label].deviceId,
  signPrivate: user.devices[label].keys.signPrivate,
  state: user.state(),
});

module.exports = {
  STATIC,
  NODE_ADMIN,
  load,
  seedOf,
  keysOf,
  deviceOf,
  recoveryOf,
  createUser,
  createAdmin,
  lookupOf,
  localOf,
  senderOf,
};
