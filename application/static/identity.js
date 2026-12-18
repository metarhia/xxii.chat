import { coded, b64u, unb64u, isB64u } from './canonical.js';
import { SUITE, checkSuite, signBytes } from './suite.js';
import { PROTOCOL_VERSION } from './protocol.js';
import { openIdentity, resetIdentity } from './identity-storage.js';
import { saveEnrollment } from './identity-storage.js';
import { describeDevice, signDescriptor } from './identity-records.js';
import { fingerprintRows, deviceIdOf } from './ids.js';
import { createGenesis, replay, deviceOf } from './account-list.js';
import { openAccountStore } from './account-store.js';
import { createAccountSource } from './account-storage.js';
import { createCredential } from './recovery-keys.js';
import { payloadOf } from './recovery-keys.js';
import { viewOf } from './account-view.js';
import { answerChallenge } from './auth.js';
import { isHandshakeInput } from './peer-session.js';
import { createCredential as deviceCredential } from './device-credential.js';
import { queueLock } from './queue-lock.js';

const DEFAULT_NAME = 'This device';
const DEFAULT_KIND = 'full';
const RESET_CONFIRM = 'reset-identity';
const SIGN_WINDOW_MS = 10000;
const SIGN_BURST = 64;
const SIGN_INPUT_MAX = 72;

const FAILURES = new Map([
  ['identity/unavailable', 'unavailable'],
  ['identity/lost', 'lost'],
  ['identity/corrupt', 'corrupt'],
  ['identity/locked', 'locked'],
]);

const browserEnv = (storage) => ({
  storage,
  locks: navigator.locks,
  persist: navigator.storage.persist?.bind(navigator.storage),
  account: createAccountSource({ storage }),
});

const failureOf = (error) => {
  const state = FAILURES.get(error?.code) ?? 'error';
  const code = error?.code ?? 'identity/error';
  const reason = error?.reason ?? '';
  return { state, code, reason, missing: [] };
};

const enrolledOf = (enrollment) => {
  if (enrollment === null) return null;
  const { from, policy, id, at } = enrollment;
  return { from, policy, id, at };
};

const publicOf = async (opened, kind) => {
  const { keys, genesisText, enrollment, name } = opened;
  const { signPublic, encPublic } = keys;
  const body = await describeDevice({ signPublic, encPublic, name, kind });
  const descriptor = await signDescriptor(body, keys.signPrivate);
  const isEnrolled = enrollment !== null;
  const userId = isEnrolled ? enrollment.userId : opened.userId;
  const genesis = isEnrolled ? enrollment.genesis : genesisText;
  const { deviceId } = keys;
  return {
    userId,
    deviceId,
    descriptor,
    genesis,
    createdAt: opened.createdAt,
    enrolled: enrolledOf(enrollment),
    fingerprints: {
      user: fingerprintRows(userId),
      device: fingerprintRows(deviceId),
    },
  };
};

const createIdentityService = (options = {}) => {
  const { name = DEFAULT_NAME, kind = DEFAULT_KIND } = options;
  const { createEnv = () => browserEnv(options.storage), check = checkSuite } =
    options;
  let account = null;
  let health = { state: 'off', code: '' };
  let status = { state: 'starting', code: '', reason: '', missing: [] };
  let published = null;
  let secret = null;
  let activeEnv = null;
  let started = null;

  const snapshot = () => ({
    ...status,
    protocol: PROTOCOL_VERSION,
    suite: SUITE,
    persisted: secret?.persisted ?? 'unknown',
    isNew: secret?.isNew ?? false,
  });

  const makeGenesis = async (keys) => {
    const { signPublic, encPublic, signPrivate } = keys;
    const device = {
      v: 1,
      deviceId: await deviceIdOf(signPublic),
      sign: b64u(signPublic),
      enc: b64u(encPublic),
      name,
      kind,
    };
    const unused = await createCredential();
    const recovery = payloadOf(unused.keys);
    const made = await createGenesis({ device, signPrivate, recovery });
    return made.text;
  };

  const sourceOf = (env) => {
    const source = options.createAccount ?? env.account;
    if (source === undefined) throw coded('account/unavailable');
    return source;
  };

  const openAccount = async (env, userId, genesis) => {
    const { backend, lock } = sourceOf(env)(userId);
    const store = await lock(() => openAccountStore({ backend, userId }));
    if (store.state() === null) await store.found(genesis);
    return store;
  };

  const mount = async (env, { userId, genesis }) => {
    try {
      account = await openAccount(env, userId, genesis);
      health = { state: 'ready', code: '' };
    } catch (error) {
      account = null;
      const code = error?.code ?? error?.message ?? 'account/error';
      health = { state: 'error', code };
    }
  };

  const settle = async (env, opened) => {
    published = await publicOf(opened, kind);
    activeEnv = env;
    secret = { keys: opened.keys, persisted: opened.persisted };
    secret.isNew = opened.isNew;
    secret.opened = opened;
    status = { state: 'ready', code: '', reason: '', missing: [] };
    await mount(env, published);
  };

  const clear = (next) => {
    published = null;
    secret = null;
    account = null;
    health = { state: 'off', code: '' };
    status = next;
  };

  const boot = async () => {
    clear({ state: 'starting', code: '', reason: '', missing: [] });
    const report = await check();
    if (!report.supported) {
      const code = 'identity/unsupported-crypto';
      const { missing } = report;
      return void clear({ state: 'unsupported', code, reason: '', missing });
    }
    try {
      const env = createEnv();
      await settle(env, await openIdentity(env, makeGenesis));
    } catch (error) {
      clear(failureOf(error));
    }
  };

  const serial = queueLock();

  const start = () => {
    started ??= serial(boot);
    return started;
  };

  const reset = async (args) => {
    if (args?.confirm !== RESET_CONFIRM) throw new Error('identity/confirm');
    await start();
    await serial(async () => {
      clear({ state: 'starting', code: '', reason: '', missing: [] });
      try {
        const env = createEnv();
        await settle(env, await resetIdentity(env, makeGenesis));
      } catch (error) {
        clear(failureOf(error));
      }
    });
    return snapshot();
  };

  const enroll = async (fields) => {
    await start();
    return serial(async () => {
      const { state, code } = status;
      if (state !== 'ready' || activeEnv === null) {
        throw coded(code || 'identity/off');
      }
      const { genesis, events = [], periods = [] } = fields;
      const { policy, id, expected, destination } = fields;
      const texts = [genesis, ...events];
      const given = texts.map((text, i) => periods[i - 1] ?? 1);
      const joined = await replay(texts, given);
      const { userId } = joined;
      if (destination !== undefined && destination !== userId) {
        throw coded('enroll/destination');
      }
      const from = published.userId;
      if (expected !== undefined && expected !== from) {
        throw coded('identity/changed');
      }
      if (userId === from) throw coded('enroll/same-user');
      const own = deviceOf(joined, secret.keys.deviceId);
      if (own === null || own.removed !== 0) throw coded('enroll/not-member');
      const store = await openAccount(activeEnv, userId, genesis);
      const page = texts.map((text, i) => ({
        seq: i + 1,
        period: given[i],
        text,
      }));
      await store.learn(page);
      const record = { userId, genesis, policy, id, from };
      const enrollment = await saveEnrollment(activeEnv, record);
      const opened = { ...secret.opened, enrollment };
      published = await publicOf(opened, kind);
      account = store;
      health = { state: 'ready', code: '' };
      return { userId, from };
    });
  };

  const use = async (task) => {
    await start();
    const { state, code } = status;
    if (state !== 'ready') throw new Error(code || 'identity/off');
    return task(secret.keys);
  };

  const useAccount = async (task) => {
    await start();
    if (account === null) throw coded(health.code || 'account/off');
    return task(account);
  };

  const membership = async () => {
    await start();
    if (account === null) return { ...health };
    try {
      const view = await viewOf(account);
      return { state: 'ready', code: '', ...view };
    } catch (error) {
      return { state: 'error', code: error?.code ?? 'account/error' };
    }
  };

  let signWindow = { start: 0, count: 0 };

  const allowSign = () => {
    const now = Date.now();
    if (now - signWindow.start > SIGN_WINDOW_MS) {
      signWindow = { start: now, count: 0 };
    }
    signWindow.count++;
    return signWindow.count <= SIGN_BURST;
  };

  const isLocked = () => activeEnv?.storage?.keys?.state === 'locked';

  const ready = async () => {
    await start();
    const { state, code } = status;
    if (state !== 'ready') throw coded(code || 'identity/off');
    if (isLocked()) throw coded('identity/locked');
  };

  const respond = async (options) => {
    const { challenge, expect, channel } = options;
    const { withEvents = false, judged = null } = options;
    await start();
    const { state, code } = status;
    if (state !== 'ready') throw new Error(code || 'identity/off');
    if (judged !== null && published.userId !== judged) {
      throw coded('identity/changed');
    }
    if (account === null) throw coded(health.code || 'account/off');
    const { deviceId, signPrivate } = secret.keys;
    const { descriptor, userId } = published;
    const events = withEvents ? account.founding() : undefined;
    return answerChallenge({
      challenge,
      keys: { deviceId, signPrivate },
      descriptor,
      userId,
      events,
      channel,
      expect,
    });
  };

  const signingKey = () => {
    try {
      return secret.keys.signPrivate;
    } catch (error) {
      if (error?.code === 'ELOCKED') throw coded('identity/locked');
      throw error;
    }
  };

  const sign = async (args) => {
    const { data } = args ?? {};
    const isText = typeof data === 'string' && data.length <= SIGN_INPUT_MAX;
    const bytes = isText && isB64u(data) ? unb64u(data) : null;
    if (!isHandshakeInput(bytes)) throw coded('identity/sign-input');
    await ready();
    const key = signingKey();
    if (!allowSign()) throw coded('identity/rate');
    const signature = await signBytes(key, bytes);
    return { signature: b64u(signature) };
  };

  const credential = async (args) => {
    await ready();
    if (account === null) throw coded(health.code || 'account/off');
    const { userId, seq, head } = account.state();
    const state = { userId, seq, head };
    const { descriptor } = published;
    return deviceCredential({ descriptor, state, scope: args?.scope });
  };

  const api = {
    state: async () => snapshot(),
    ready: async () => {
      await start();
      return snapshot();
    },
    identity: async () => {
      await start();
      return published;
    },
    capabilities: async () => {
      await start();
      const supported = status.state !== 'unsupported';
      return {
        protocol: PROTOCOL_VERSION,
        suite: SUITE,
        supported,
        missing: status.missing,
        identity: status.state === 'ready',
      };
    },
    membership,
    credential,
    sign,
    reset,
  };

  return {
    api,
    start,
    use,
    enroll,
    useAccount,
    respond,
    snapshot,
  };
};

export { SIGN_BURST, createIdentityService };
