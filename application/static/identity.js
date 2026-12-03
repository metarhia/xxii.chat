import { SUITE, checkSuite } from './suite.js';
import { PROTOCOL_VERSION } from './protocol.js';
import { createBrowserEnv } from './identity-opfs.js';
import { openIdentity, resetIdentity } from './identity-storage.js';
import { saveEnrollment } from './identity-storage.js';
import { describeDevice, signDescriptor } from './identity-records.js';
import { createGenesis, readGenesis } from './identity-records.js';
import { fingerprintRows } from './ids.js';
import { initStore, openStore } from './membership-store.js';
import { createMembershipSource } from './membership-opfs.js';
import { viewOf } from './membership-view.js';
import { answerChallenge } from './auth.js';

const DEFAULT_NAME = 'This device';
const DEFAULT_KIND = 'desktop';
const RESET_CONFIRM = 'reset-identity';
const AUTH_WINDOW_MS = 10000;
const AUTH_BURST = 16;
const PEER_EXPECT = ['audience', 'binding'];

const FAILURES = new Map([
  ['identity/unavailable', 'unavailable'],
  ['identity/lost', 'lost'],
  ['identity/corrupt', 'corrupt'],
]);

const browserEnv = () => ({
  ...createBrowserEnv(),
  membership: createMembershipSource(),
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

const publicOf = async (opened) => {
  const { keys, genesisText, enrollment } = opened;
  const own = await readGenesis(genesisText);
  const descriptor = await signDescriptor(own.device, keys.signPrivate);
  const isEnrolled = enrollment !== null;
  const userId = isEnrolled ? enrollment.userId : own.userId;
  const genesis = isEnrolled ? enrollment.genesis : genesisText;
  const { deviceId } = keys;
  return {
    userId,
    deviceId,
    descriptor,
    genesis,
    createdAt: own.body.created,
    enrolled: enrolledOf(enrollment),
    fingerprints: {
      user: fingerprintRows(userId),
      device: fingerprintRows(deviceId),
    },
  };
};

const coded = (code) => {
  const error = new Error(code);
  error.code = code;
  return error;
};

const createIdentityService = (options = {}) => {
  const { name = DEFAULT_NAME, kind = DEFAULT_KIND } = options;
  const { createEnv = browserEnv, check = checkSuite } = options;
  let members = null;
  let health = { state: 'off', code: '' };
  let status = { state: 'starting', code: '', reason: '', missing: [] };
  let published = null;
  let secret = null;
  let activeEnv = null;
  let started = null;
  let queue = Promise.resolve();

  const snapshot = () => ({
    ...status,
    protocol: PROTOCOL_VERSION,
    suite: SUITE,
    persisted: secret?.persisted ?? 'unknown',
    isNew: secret?.isNew ?? false,
  });

  const makeGenesis = async (keys) => {
    const { signPublic, encPublic, signPrivate } = keys;
    const device = await describeDevice({ signPublic, encPublic, name, kind });
    const made = await createGenesis({ device, signPrivate });
    return made.text;
  };

  const mount = async (env, { userId, genesis }) => {
    try {
      const source = options.createMembership ?? env.membership;
      if (source === undefined) throw new Error('membership/unavailable');
      const { backend, lock } = source(userId);
      await lock(() => initStore({ backend, genesis, expectedUserId: userId }));
      members = await openStore({ backend, lock });
      health = { state: 'ready', code: '' };
    } catch (error) {
      members = null;
      const code = error?.code ?? error?.message ?? 'membership/error';
      health = { state: 'error', code };
    }
  };

  const settle = async (env, opened) => {
    published = await publicOf(opened);
    activeEnv = env;
    secret = { keys: opened.keys, persisted: opened.persisted };
    secret.isNew = opened.isNew;
    secret.genesisText = opened.genesisText;
    status = { state: 'ready', code: '', reason: '', missing: [] };
    await mount(env, published);
  };

  const clear = (next) => {
    published = null;
    secret = null;
    members = null;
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

  const serial = (task) => {
    const next = queue.then(task, task);
    queue = next.catch(() => {});
    return next;
  };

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
      const { genesis, events, policy, id, expected, destination } = fields;
      const read = await readGenesis(genesis);
      const { userId } = read;
      if (destination !== undefined && destination !== userId) {
        throw coded('enroll/destination');
      }
      const from = published.userId;
      if (expected !== undefined && expected !== from) {
        throw coded('identity/changed');
      }
      if (userId === from) throw coded('enroll/same-user');
      const source = options.createMembership ?? activeEnv.membership;
      if (source === undefined) throw coded('membership/unavailable');
      const { backend, lock } = source(userId);
      await lock(() => initStore({ backend, genesis, expectedUserId: userId }));
      const store = await openStore({ backend, lock });
      for (let at = 0; at < events.length; at += 64) {
        await store.submitChain(events.slice(at, at + 64));
      }
      const added = await store.status();
      const { deviceId } = secret.keys;
      if (added.conflict) throw coded('enroll/conflict');
      if (!added.state.devices.has(deviceId)) throw coded('enroll/not-member');
      const record = { userId, genesis, policy, id, from };
      const enrollment = await saveEnrollment(activeEnv, record);
      const keys = secret.keys;
      const opened = { keys, genesisText: secret.genesisText, enrollment };
      published = await publicOf(opened);
      members = store;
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

  const useMembership = async (task) => {
    await start();
    if (members === null) throw new Error(health.code || 'membership/off');
    return task(members);
  };

  const membership = async () => {
    await start();
    if (members === null) return { ...health };
    try {
      return { state: 'ready', code: '', ...viewOf(await members.status()) };
    } catch (error) {
      return { state: 'error', code: error?.code ?? 'membership/error' };
    }
  };

  let authWindow = { start: 0, count: 0 };

  const allowAuth = () => {
    const now = Date.now();
    if (now - authWindow.start > AUTH_WINDOW_MS) {
      authWindow = { start: now, count: 0 };
    }
    authWindow.count++;
    return authWindow.count <= AUTH_BURST;
  };

  const respond = async (challenge, expect, withProof = true) => {
    await start();
    const { state, code } = status;
    if (state !== 'ready') throw new Error(code || 'identity/off');
    if (members === null) throw new Error(health.code || 'membership/off');
    const { deviceId, signPrivate } = secret.keys;
    const { descriptor, genesis } = published;
    return answerChallenge({
      challenge,
      keys: { deviceId, signPrivate },
      descriptor,
      genesis,
      store: members,
      expect,
      withProof,
      anchored: true,
    });
  };

  const authenticate = async (args) => {
    const { challenge, purpose, expect = {} } = args ?? {};
    if (purpose !== 'peer') throw new Error('auth/purpose');
    if (typeof challenge !== 'string') throw new Error('auth/challenge-shape');
    const extra = Object.keys(expect).filter((k) => !PEER_EXPECT.includes(k));
    if (extra.length > 0) throw new Error('auth/expect');
    if (!allowAuth()) throw new Error('auth/rate');
    const bound = { ...expect, role: 'peer' };
    const { text } = await respond(challenge, bound, true);
    return { response: text };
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
    authenticate,
    reset,
  };

  return {
    api,
    start,
    use,
    enroll,
    useMembership,
    respond,
    snapshot,
    RESET_CONFIRM,
  };
};

export { RESET_CONFIRM, createIdentityService };
