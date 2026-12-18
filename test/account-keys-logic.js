'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const loadKeys = () => import('../application/static/account-keys.js');
const loadSuite = () => import('../application/static/suite.js');
const loadCanonical = () => import('../application/static/canonical.js');

const USER = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);

const codeOf = async (task) => {
  try {
    await task();
    return '';
  } catch (error) {
    return error.code ?? error.message;
  }
};

const setup = async () => {
  const keys = await loadKeys();
  const suite = await loadSuite();
  const { b64u } = await loadCanonical();
  const device = async (fill) => {
    const pair = await suite.generateAgreement();
    const deviceId = fill.repeat(64);
    return { deviceId, enc: b64u(pair.publicKey), keys: pair };
  };
  const first = await device('1');
  const second = await device('2');
  const recovery = await device('9');
  return { keys, first, second, recovery, b64u };
};

const makeChain = async (ctx) => {
  const { keys, first, second, recovery } = ctx;
  const base = { userId: USER, recovery: recovery.enc };
  const zeroOptions = { ...base, number: 0, devices: [first], priorSeed: null };
  const zero = await keys.makeKey(zeroOptions);
  const devices = [second, first];
  const oneOptions = { ...base, number: 1, devices, priorSeed: zero.seed };
  const one = await keys.makeKey(oneOptions);
  return { zero, one };
};

const ownOf = (device) => ({
  userId: USER,
  deviceId: device.deviceId,
  keys: device.keys,
});

test('a number is sealed for each full device and the recovery', async () => {
  const ctx = await setup();
  const { keys, first, second, recovery } = ctx;
  const { one } = await makeChain(ctx);
  const ids = one.key.seals.map((item) => item[0]);
  assert.deepEqual(ids, [first.deviceId, second.deviceId]);
  assert.deepEqual(await keys.openKey(one.key, ownOf(first)), one.seed);
  assert.deepEqual(await keys.openKey(one.key, ownOf(second)), one.seed);
  const options = { userId: USER, keys: recovery.keys };
  assert.deepEqual(await keys.openRecovery(one.key, options), one.seed);
  assert.equal(await keys.publicOfSeed(one.seed), one.key.public);
});

test('a later device seal opens the current number', async () => {
  const ctx = await setup();
  const { keys, first, second } = ctx;
  const { zero } = await makeChain(ctx);
  const sealed = await keys.sealSeedFor(
    USER,
    0,
    second.deviceId,
    second.enc,
    zero.seed,
  );
  const seals = [[first.deviceId].concat(zero.key.seals[0].slice(1))];
  seals.push([second.deviceId].concat(sealed));
  const key = { ...zero.key, seals };
  assert.deepEqual(await keys.openKey(key, ownOf(second)), zero.seed);
});

test('each number opens the one before it', async () => {
  const ctx = await setup();
  const { keys } = ctx;
  const { zero, one } = await makeChain(ctx);
  const back = { userId: USER, seed: one.seed, priorPublic: zero.key.public };
  assert.deepEqual(await keys.openPrior(one.key, back), zero.seed);
  const wrong = { ...back, priorPublic: one.key.public };
  const named = await codeOf(() => keys.openPrior(one.key, wrong));
  assert.equal(named, 'account-key/public');
  const first = { userId: USER, seed: zero.seed, priorPublic: '' };
  const code = await codeOf(() => keys.openPrior(zero.key, first));
  assert.equal(code, 'account-key/prior');
});

test('the shape of a number is checked against the devices', async () => {
  const ctx = await setup();
  const { keys, first, second } = ctx;
  const { zero, one } = await makeChain(ctx);
  const devices = [second.deviceId, first.deviceId];
  const single = { number: 0, devices: [first.deviceId] };
  const check = (key, options) => codeOf(() => keys.checkKey(key, options));
  assert.equal(await check(one.key, { number: 1, devices }), '');
  assert.equal(await check(zero.key, single), '');
  const fewer = { number: 1, devices: [first.deviceId] };
  assert.equal(await check(one.key, fewer), 'account-key/devices');
  const later = { number: 2, devices };
  assert.equal(await check(one.key, later), 'account-key/number');
  const noPrior = { ...one.key, prior: null };
  const current = { number: 1, devices };
  assert.equal(await check(noPrior, current), 'account-key/prior');
  const withPrior = { ...zero.key, prior: one.key.prior };
  assert.equal(await check(withPrior, single), 'account-key/prior');
  const unsorted = { ...one.key, seals: one.key.seals.toReversed() };
  assert.equal(await check(unsorted, current), 'account-key/shape');
  const extra = { ...one.key, extra: 1 };
  assert.equal(await check(extra, current), 'account-key/shape');
});

test('a seal opens only for its account, number and device', async () => {
  const ctx = await setup();
  const { keys, first, second } = ctx;
  const { one } = await makeChain(ctx);
  const other = { ...ownOf(first), userId: OTHER };
  const foreign = await codeOf(() => keys.openKey(one.key, other));
  assert.equal(foreign, 'account-key/open');
  const firstSeal = one.key.seals[0].slice(1);
  const moved = { ...one.key, seals: [[second.deviceId].concat(firstSeal)] };
  const asSecond = await codeOf(() => keys.openKey(moved, ownOf(second)));
  assert.equal(asSecond, 'account-key/open');
  const renumbered = { ...one.key, number: 2 };
  const code = await codeOf(() => keys.openKey(renumbered, ownOf(first)));
  assert.equal(code, 'account-key/open');
  const absent = await codeOf(() =>
    keys.openKey({ ...one.key, seals: [] }, ownOf(first)),
  );
  assert.equal(absent, 'account-key/absent');
});

test('an opened seed must match the public key of its number', async () => {
  const ctx = await setup();
  const { keys, first } = ctx;
  const { zero, one } = await makeChain(ctx);
  const swapped = { ...one.key, public: zero.key.public };
  const code = await codeOf(() => keys.openKey(swapped, ownOf(first)));
  assert.equal(code, 'account-key/public');
});

test('errors carry only a code', async () => {
  const ctx = await setup();
  const { keys, first, b64u } = ctx;
  const { zero, one } = await makeChain(ctx);
  const swapped = { ...one.key, public: zero.key.public };
  const error = await keys.openKey(swapped, ownOf(first)).catch((e) => e);
  const text = `${error.message} ${error.code} ${JSON.stringify(error)}`;
  assert.equal(text.includes(b64u(one.seed)), false);
  assert.equal(text.includes(b64u(zero.seed)), false);
  assert.equal(error.cause, undefined);
});

test('personal keys and names depend on account and number', async () => {
  const ctx = await setup();
  const { keys, b64u } = ctx;
  const { zero, one } = await makeChain(ctx);
  const zeroKey = b64u(await keys.personalKey(zero.seed, USER, 0));
  const sameKey = b64u(await keys.personalKey(zero.seed, USER, 0));
  const oneKey = b64u(await keys.personalKey(one.seed, USER, 1));
  const otherKey = b64u(await keys.personalKey(zero.seed, OTHER, 0));
  assert.equal(zeroKey, sameKey);
  assert.notEqual(zeroKey, oneKey);
  assert.notEqual(zeroKey, otherKey);
  const names = await keys.nameKey(zero.seed, USER);
  const otherNames = await keys.nameKey(zero.seed, OTHER);
  const clear = `contacts:${OTHER}`;
  const name = await keys.nameOf(names, clear);
  assert.equal(name.length, 43);
  assert.equal(name, await keys.nameOf(names, clear));
  assert.notEqual(name, await keys.nameOf(names, `contacts:${USER}`));
  assert.notEqual(name, await keys.nameOf(otherNames, clear));
});

test('agreement keys are accepted only in canonical form', async () => {
  const ctx = await setup();
  const { keys, first, b64u } = ctx;
  const suite = await loadSuite();
  const fromHex = (text) => Uint8Array.from(Buffer.from(text, 'hex'));
  const refused = [
    '00'.repeat(32),
    `01${'00'.repeat(31)}`,
    `e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800`,
    `ec${'ff'.repeat(30)}7f`,
    `ed${'ff'.repeat(30)}7f`,
    `ee${'ff'.repeat(30)}7f`,
    `ef${'ff'.repeat(30)}7f`,
    `${'ff'.repeat(31)}7f`,
    `${'00'.repeat(31)}80`,
    `09${'00'.repeat(30)}80`,
    '00'.repeat(31),
  ];
  for (const text of refused) {
    assert.equal(suite.isAgreementPublic(fromHex(text)), false, text);
  }
  const own = Uint8Array.from(Buffer.from(first.enc, 'base64url'));
  assert.equal(suite.isAgreementPublic(own), true);
  assert.equal(suite.isAgreementPublic(fromHex(`09${'00'.repeat(31)}`)), true);
  const { one } = await makeChain(ctx);
  const devices = one.key.seals.map((item) => item[0]);
  for (const text of refused.slice(0, 10)) {
    const key = { ...one.key, public: b64u(fromHex(text)) };
    const code = await codeOf(() => keys.checkKey(key, { number: 1, devices }));
    assert.equal(code, 'account-key/shape', text);
  }
});
