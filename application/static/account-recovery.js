import { b64u, fail } from './canonical.js';
import { sign } from './suite.js';
import { isUserId, randomId } from './ids.js';
import { readEvent, replay, deviceOf, signPop } from './account-list.js';
import { createRecover } from './account-list.js';
import { follow } from './account-cache.js';
import { openRecovery } from './account-keys.js';
import { isRegistered } from './account-view.js';
import { deriveKeys, payloadOf } from './recovery-keys.js';
import { importPackage } from './recovery.js';

const VERSION = 2;
const MAX_SIZE = 4 * 1024 * 1024;
const GENESIS_USER = '';
const READ_PURPOSE = 'account-read';
const READ_MAX_BYTES = 1024;

const isPresent = (device) => device !== null && device.removed === 0;

const isPeriod = (period, before = 1) =>
  Number.isSafeInteger(period) && period >= before;

const byAdded = (a, b) => {
  if (a.added !== b.added) return a.added - b.added;
  return a.deviceId < b.deviceId ? -1 : 1;
};

const exportAccount = (identity) =>
  identity.useAccount(async (store) => {
    const registered = await isRegistered(store);
    if (!registered) fail('recover/unavailable');
    const texts = store.texts();
    const periods = store.periods();
    const text = JSON.stringify({ v: VERSION, texts, periods });
    if (text.length > MAX_SIZE) fail('recover/size');
    return text;
  });

const parseBundle = (bundle) => {
  const isText = typeof bundle === 'string' && bundle.length <= MAX_SIZE;
  if (!isText) fail('recover/size');
  let value = null;
  try {
    value = JSON.parse(bundle);
  } catch {
    fail('recover/bundle');
  }
  const texts = value?.texts;
  const periods = value?.periods;
  const isShape =
    value?.v === VERSION &&
    Array.isArray(texts) &&
    texts.length > 0 &&
    texts.every((text) => typeof text === 'string') &&
    Array.isArray(periods) &&
    periods.length === texts.length &&
    periods.every((period, i) => isPeriod(period, periods[i - 1]));
  if (!isShape) fail('recover/bundle');
  return { texts, periods };
};

const readBundle = async (bundle) => {
  const { texts, periods } = parseBundle(bundle);
  const replayed = replay(texts, periods);
  const state = await replayed.catch(() => fail('recover/bundle'));
  return { texts, periods, state };
};

const fromNode = async (read, userId, keys) => {
  const signRead = async (body) => {
    const { privateKey } = keys.sign;
    return b64u(await sign(privateKey, READ_PURPOSE, body, READ_MAX_BYTES));
  };
  const reader = await read(userId, signRead);
  const texts = [];
  const periods = [];
  const onEvent = async (event) => {
    texts.push(event.text);
    periods.push(event.period);
  };
  const pages = (id, after) => reader(after);
  const kept = await follow(pages, userId, null, { onEvent });
  return { texts, periods, state: kept.state };
};

const listOf = async (options) => {
  const { read = null, args = {}, keys = null } = options;
  const { bundle } = args;
  const kept = bundle === undefined ? null : await readBundle(bundle);
  const userId = args.userId ?? kept?.state.userId;
  if (!isUserId(userId)) fail('recover/user');
  if (kept !== null && kept.state.userId !== userId) fail('recover/bundle');
  if (read === null || keys === null) {
    if (kept === null) fail('recover/unavailable');
    return { ...kept, fresh: false };
  }
  try {
    const found = await fromNode(read, userId, keys);
    return { ...found, fresh: true };
  } catch (error) {
    if (kept === null) throw error;
    return { ...kept, fresh: false };
  }
};

const withKeys = async (credential, task) => {
  if (credential === undefined) return task(null);
  const secret = await importPackage(credential);
  try {
    return await task(await deriveKeys(secret));
  } finally {
    secret.fill(0);
  }
};

const reviewBackup = async (options) => {
  const { read, args = {} } = options;
  return withKeys(args.credential, async (keys) => {
    const { state, fresh } = await listOf({ read, args, keys });
    const present = state.devices.filter(isPresent).toSorted(byAdded);
    const devices = present.map((device) => ({
      deviceId: device.deviceId,
      name: device.name,
      kind: device.kind,
      isAdmin: device.deviceId === state.admin,
    }));
    return { userId: state.userId, devices, fresh };
  });
};

const keptOf = (keep, state) => {
  const isKept = (id) => isPresent(deviceOf(state, id));
  if (!Array.isArray(keep) || !keep.every(isKept)) fail('recover/keep');
  return [...new Set(keep)].toSorted();
};

const lastKey = async (texts) => {
  let key = null;
  for (const text of texts) {
    const { record } = await readEvent(text);
    if (record.key !== undefined) key = record.key;
  }
  return key;
};

const seedOf = async (texts, state, keys) => {
  const key = await lastKey(texts);
  const isGenesis = key.number === 0;
  const userId = isGenesis ? GENESIS_USER : state.userId;
  return openRecovery(key, { userId, keys: keys.enc });
};

const isAlone = (identity) =>
  identity.useAccount((store) => {
    const present = store.state().devices.filter(isPresent);
    return present.length === 1;
  });

const recoverAccount = async (options) => {
  const { identity, send, read, args = {} } = options;
  const { credential, expected, keep = [] } = args;
  const own = await identity.api.identity();
  if (!own || own.userId !== expected) fail('identity/changed');
  const alone = await isAlone(identity);
  if (own.enrolled || !alone) fail('recover/already-linked');
  if (credential === undefined) fail('recover/credential');
  const enroll = (texts, given) => {
    const [genesis, ...events] = texts;
    const id = randomId();
    const policy = 'replace';
    const fields = { genesis, events, periods: given, policy, id, expected };
    return identity.enroll(fields);
  };
  return withKeys(credential, async (keys) => {
    const found = await listOf({ read, args, keys });
    const { texts, periods, state } = found;
    const { userId } = state;
    if (userId === own.userId) fail('recover/bundle');
    const isOwn = state.recovery.sign === b64u(keys.sign.publicKey);
    if (!isOwn) fail('recover/credential');
    const isSent = isPresent(deviceOf(state, own.deviceId));
    if (isSent) return enroll(texts, periods.slice(1));
    const kept = keptOf(keep, state);
    const seed = await seedOf(texts, state, keys);
    const device = { ...own.descriptor };
    delete device.sig;
    const pop = await identity.use(({ signPrivate }) =>
      signPop({ userId, device, action: 'recover', signPrivate }),
    );
    const made = await createRecover({
      state,
      recoveryPrivate: keys.sign.privateKey,
      device,
      pop,
      keep: kept,
      recovery: payloadOf(keys),
      seed,
    });
    await send(userId, [made.text]);
    const given = [...periods.slice(1), periods.at(-1)];
    return enroll([...texts, made.text], given);
  });
};

export { MAX_SIZE, exportAccount, reviewBackup, recoverAccount };
