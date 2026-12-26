import { fail, utf8, b64u, unb64u, isB64u, isHex } from './canonical.js';
import { canonical, domainBytes, hasExactKeys, isCount } from './canonical.js';
import { randomBytes, hkdf, hmac, isAgreementPublic } from './suite.js';
import { sealBase, openBase, deriveKeyPair } from './hpke.js';

const SEED_BYTES = 32;
const PUBLIC_BYTES = 32;
const SEALED_BYTES = SEED_BYTES + 16;
const INFO_MAX_BYTES = 512;
const MAX_DEVICES = 32;
const MAX_NUMBER = 0xffffffff;
const EMPTY = new Uint8Array(0);
const KEY_FIELDS = ['number', 'public', 'seals', 'recovery', 'prior'];

const seedInfo = (userId, number, to) => {
  const body = canonical({ userId, number, to }, INFO_MAX_BYTES);
  return domainBytes('account-key', body);
};

const sealSeedFor = async (userId, number, to, enc, seed) => {
  const info = seedInfo(userId, number, to);
  const target = unb64u(enc, PUBLIC_BYTES);
  const sealed = await sealBase(target, info, EMPTY, seed);
  return [b64u(sealed.enc), b64u(sealed.ct)];
};

const openSeed = async (pair, options) => {
  const { userId, number, to, keys } = options;
  const info = seedInfo(userId, number, to);
  const enc = unb64u(pair[0], PUBLIC_BYTES);
  const sealed = unb64u(pair[1], SEALED_BYTES);
  const opening = openBase(enc, keys, info, EMPTY, sealed);
  return opening.catch(() => fail('account-key/open'));
};

const publicOfSeed = async (seed) => {
  if (seed.length !== SEED_BYTES) fail('account-key/seed');
  const pair = await deriveKeyPair(seed);
  return b64u(pair.publicKey);
};

const pairOfSeed = async (seed) => {
  const pair = await deriveKeyPair(seed);
  return { privateKey: pair.privateKey, publicKey: pair.publicKey };
};

const isPublicText = (text) =>
  isB64u(text, PUBLIC_BYTES) && isAgreementPublic(unb64u(text));

const byDevice = (a, b) => (a.deviceId < b.deviceId ? -1 : 1);

const makeKey = async (options) => {
  const { userId, number, devices, recovery, priorSeed } = options;
  const seed = randomBytes(SEED_BYTES);
  const publicKey = await publicOfSeed(seed);
  const seals = [];
  for (const device of devices.toSorted(byDevice)) {
    const to = device.deviceId;
    const sealed = await sealSeedFor(userId, number, to, device.enc, seed);
    seals.push([to].concat(sealed));
  }
  const recoverySeal = await sealSeedFor(
    userId,
    number,
    'recovery',
    recovery,
    seed,
  );
  const prior =
    priorSeed === null
      ? null
      : await sealSeedFor(userId, number, 'prior', publicKey, priorSeed);
  const key = {
    number,
    public: publicKey,
    seals,
    recovery: recoverySeal,
    prior,
  };
  return { key, seed };
};

const isSeal = (pair) =>
  Array.isArray(pair) &&
  pair.length === 2 &&
  isB64u(pair[0], PUBLIC_BYTES) &&
  isB64u(pair[1], SEALED_BYTES);

const isDeviceSeal = (item) =>
  Array.isArray(item) &&
  item.length === 3 &&
  isHex(item[0], 32) &&
  isSeal(item.slice(1));

const checkSeals = (seals, devices) => {
  if (!Array.isArray(seals) || seals.length > MAX_DEVICES) {
    fail('account-key/shape');
  }
  if (!seals.every(isDeviceSeal)) fail('account-key/shape');
  const ids = seals.map((item) => item[0]);
  const isSorted = ids.every((id, i) => i === 0 || ids[i - 1] < id);
  if (!isSorted) fail('account-key/shape');
  const expected = devices.toSorted();
  const isSame =
    ids.length === expected.length && ids.every((id, i) => id === expected[i]);
  if (!isSame) fail('account-key/devices');
};

const checkKey = (key, options) => {
  const { number, devices } = options;
  if (!hasExactKeys(key, KEY_FIELDS)) fail('account-key/shape');
  if (!isCount(key.number, MAX_NUMBER)) fail('account-key/shape');
  if (key.number !== number) fail('account-key/number');
  if (!isPublicText(key.public)) fail('account-key/shape');
  if (!isSeal(key.recovery)) fail('account-key/shape');
  const isFirst = number === 0;
  const hasPrior = key.prior !== null;
  if (hasPrior === isFirst) fail('account-key/prior');
  if (hasPrior && !isSeal(key.prior)) fail('account-key/shape');
  checkSeals(key.seals, devices);
};

const checkPublic = async (key, seed) => {
  const publicKey = await publicOfSeed(seed);
  if (publicKey !== key.public) fail('account-key/public');
  return seed;
};

const openKey = async (key, options) => {
  const { userId, deviceId, keys } = options;
  const own = key.seals.find((item) => item[0] === deviceId);
  if (!own) fail('account-key/absent');
  const to = deviceId;
  const pair = own.slice(1);
  const opened = { userId, number: key.number, to, keys };
  const seed = await openSeed(pair, opened);
  return checkPublic(key, seed);
};

const openRecovery = async (key, options) => {
  const { userId, keys } = options;
  const opened = { userId, number: key.number, to: 'recovery', keys };
  const seed = await openSeed(key.recovery, opened);
  return checkPublic(key, seed);
};

const openPrior = async (key, options) => {
  const { userId, seed, priorPublic } = options;
  if (key.prior === null) fail('account-key/prior');
  await checkPublic(key, seed);
  const keys = await pairOfSeed(seed);
  const opened = { userId, number: key.number, to: 'prior', keys };
  const prior = await openSeed(key.prior, opened);
  const publicKey = await publicOfSeed(prior);
  if (publicKey !== priorPublic) fail('account-key/public');
  return prior;
};

const personalKey = (seed, userId, number) => {
  const info = domainBytes('personal-key', utf8(`${number}`));
  return hkdf(seed, utf8(userId), info, 32);
};

const nameKey = (seed, userId) => {
  const info = domainBytes('personal-name', EMPTY);
  return hkdf(seed, utf8(userId), info, 32);
};

const nameOf = async (key, clear) => b64u(await hmac(key, utf8(clear)));

export { MAX_DEVICES, makeKey, sealSeedFor, checkKey };
export { openKey, openRecovery, openPrior, publicOfSeed, pairOfSeed };
export { personalKey, nameKey, nameOf, isPublicText, isSeal };
