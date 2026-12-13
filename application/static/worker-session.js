import {
  SESSION_TYPE,
  SESSION_CHANNEL,
  SKEW_MS,
  PARTICIPANTS_MS,
  LOCK_DEFAULTS,
  lockSettingsOf,
  skewOf,
  sessionProblem,
  retryDelay,
  isDerivation,
  sessionError,
  lockedResponse,
  MAX_DELAY_MS,
} from './session-rules.js';
import { productId } from './storage-schema.js';
import { WORKER_CONTRACT } from './release-contract.js';

const isKey = (key) =>
  typeof globalThis.CryptoKey === 'function' &&
  key instanceof globalThis.CryptoKey;

const isTime = (value, now) =>
  Number.isSafeInteger(value) && value > 0 && value <= now + SKEW_MS;

const wrong = () => sessionError('session/wrong', 'Wrong password');

const lockedError = () => sessionError('ELOCKED', 'Storage is locked');

const ATTEMPTS = { entity: 'installation', scope: 'local:installation' };

const ATTEMPTS_ID = productId(ATTEMPTS.entity, ATTEMPTS.scope, 'unlock');

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

const attemptsOf = (record) => {
  const { entity, scope } = record ?? {};
  const { failures, retryAt } = record?.data ?? {};
  const valid =
    entity === ATTEMPTS.entity &&
    scope === ATTEMPTS.scope &&
    isCount(failures) &&
    isCount(retryAt);
  return valid ? { failures, retryAt } : { failures: 0, retryAt: 0 };
};

const createWorkerSession = (options) => {
  const { scope, current, readPolicy, report } = options;
  const now = options.now ?? (() => Date.now());
  const skew = options.skew ?? (() => skewOf());
  const channel = options.channel ?? new BroadcastChannel(SESSION_CHANNEL);
  const participants = new Set();
  const retired = new Set();
  let session = null;
  let policy = { ...LOCK_DEFAULTS };
  let reason = '';
  let failures = 0;
  let retryAt = 0;
  let timer = null;
  let pruning = null;
  let queue = Promise.resolve();

  const broadcast = (message) => channel.postMessage(message);

  const problem = () => {
    if (participants.size === 0) return 'ended';
    const found = sessionProblem(session, policy, { now: now(), skew: skew() });
    if (found === '') session.skew0 = skew();
    return found;
  };

  const validate = () => {
    const found = problem();
    if (found === '') return true;
    reason ||= found;
    return false;
  };

  const forgetNotifications = async () => {
    const shown = await scope.registration?.getNotifications?.();
    for (const notification of shown ?? []) notification.close();
  };

  const end = () => {
    if (session !== null) retired.add(session.id);
    session = null;
    participants.clear();
    reason = '';
    clearInterval(timer);
    timer = null;
  };

  const locked = () => {
    if (session === null) return;
    const { id } = session;
    const why = reason || 'lock';
    end();
    broadcast({ op: 'lock', id, reason: why });
    forgetNotifications().catch(report);
  };

  const lock = async (why) => {
    if (session === null) return;
    reason ||= why;
    const holder = await current();
    if (holder?.keys.state === 'unlocked') await holder.keys.lock();
    locked();
  };

  const prune = () => {
    pruning ??= (async () => {
      for (const id of [...participants]) {
        const client = await scope.clients.get(id);
        if (!client) participants.delete(id);
      }
    })().finally(() => {
      pruning = null;
    });
    return pruning;
  };

  const checkParticipants = async () => {
    if (session === null) return;
    await prune();
    if (session !== null && participants.size === 0) await lock('ended');
  };

  const begin = (fields, clientId) => {
    end();
    session = fields;
    participants.add(clientId);
    timer = setInterval(() => {
      checkParticipants().catch(report);
    }, PARTICIPANTS_MS);
  };

  const refreshPolicy = async (holder) => {
    try {
      policy = lockSettingsOf(await readPolicy(holder.storage));
    } catch (error) {
      report(error);
    }
  };

  const required = async () => {
    const holder = await current();
    if (!holder) throw sessionError('session/unsupported', 'No storage');
    await refreshPolicy(holder);
    return holder;
  };

  const throttle = () => {
    if (now() < retryAt) {
      throw sessionError('session/wait', 'Try again later', { retryAt });
    }
  };

  const restoreAttempts = async (holder) => {
    try {
      const record = await holder.storage.readRecord(ATTEMPTS_ID);
      const restored = attemptsOf(record);
      failures = restored.failures;
      retryAt = Math.min(restored.retryAt, now() + MAX_DELAY_MS);
    } catch (error) {
      report(error);
    }
  };

  const saveAttempts = async () => {
    const holder = await current();
    const data = { failures, retryAt };
    await holder?.storage.set(ATTEMPTS_ID, data, ATTEMPTS).catch(report);
  };

  const failed = async () => {
    failures++;
    retryAt = now() + retryDelay(failures);
    await saveAttempts();
  };

  const succeeded = async () => {
    if (failures === 0 && retryAt === 0) return;
    failures = 0;
    retryAt = 0;
    await saveAttempts();
  };

  const checked = async (keys, key) => {
    throttle();
    if (!isKey(key)) throw new TypeError('An unlock key is required');
    const valid = await keys.verify(key);
    if (!valid) {
      await failed();
      throw wrong();
    }
    await succeeded();
  };

  const joined = () => {
    if (session === null) throw lockedError();
    const { id, key, unlockedAt, lastActivity } = session;
    return { id, key, unlockedAt, lastActivity, policy: { ...policy } };
  };

  const publicSession = () => {
    if (session === null) return null;
    const { id, unlockedAt, lastActivity } = session;
    return { id, unlockedAt, lastActivity };
  };

  const activated = async (holder) => {
    try {
      if (holder.keys.state !== 'unlocked') throw lockedError();
      await holder.activate();
      if (session === null || holder.keys.state !== 'unlocked') {
        throw lockedError();
      }
    } catch (error) {
      reason ||= 'error';
      if (holder.keys.state === 'unlocked') {
        await holder.keys.lock().catch(report);
      }
      locked();
      end();
      throw error;
    }
    return joined();
  };

  const live = (holder) => {
    if (session !== null && holder.keys.state !== 'unlocked') locked();
    return session !== null;
  };

  const unlockWith = async (holder, key) => {
    try {
      await holder.keys.unlock(key);
    } catch (error) {
      end();
      if (error.code !== 'EKEY') throw error;
      await failed();
      throw wrong();
    }
    await succeeded();
    return activated(holder);
  };

  const status = async () => {
    const holder = await required();
    const { sealed, derivation } = await holder.keys.protection();
    return {
      state: holder.keys.state,
      derivation: sealed ? derivation : null,
      session: publicSession(),
      policy: { ...policy },
      retryAt,
    };
  };

  const unlock = async ({ key }, clientId) => {
    const holder = await required();
    throttle();
    if (!isKey(key)) throw new TypeError('An unlock key is required');
    if (holder.keys.state === 'unprotected') {
      throw sessionError('session/unprotected', 'Storage is not protected');
    }
    if (live(holder)) {
      await checked(holder.keys, key);
      participants.add(clientId);
      return activated(holder);
    }
    const at = now();
    const id = crypto.randomUUID();
    const fields = { id, key, unlockedAt: at, lastActivity: at, skew0: skew() };
    begin(fields, clientId);
    const result = await unlockWith(holder, key);
    broadcast({ op: 'unlocked', id });
    return result;
  };

  const resume = async (input, clientId) => {
    const { key, id, unlockedAt, lastActivity } = input;
    const holder = await required();
    throttle();
    if (live(holder)) {
      if (session.id !== id) throw sessionError('session/other', 'Reload');
      if (!validate()) {
        await lock(reason);
        throw sessionError('session/expired', 'Session ended');
      }
      await checked(holder.keys, key);
      participants.add(clientId);
      return activated(holder);
    }
    if (holder.keys.state !== 'locked') {
      throw sessionError('session/none', 'No session to resume');
    }
    if (retired.has(id)) throw sessionError('session/expired', 'Session ended');
    const at = now();
    const valid =
      isKey(key) &&
      typeof id === 'string' &&
      id.length > 0 &&
      isTime(unlockedAt, at) &&
      isTime(lastActivity, at) &&
      lastActivity >= unlockedAt;
    if (!valid) throw new TypeError('Invalid session');
    const fields = { id, key, unlockedAt, lastActivity, skew0: skew() };
    if (sessionProblem(fields, policy, { now: at, skew: skew() }) !== '') {
      throw sessionError('session/expired', 'Session ended');
    }
    begin(fields, clientId);
    const result = await unlockWith(holder, key);
    broadcast({ op: 'unlocked', id });
    return result;
  };

  const join = async (input, clientId) => {
    const holder = await required();
    const { state } = holder.keys;
    if (state === 'unprotected') return { state, session: null };
    if (!live(holder)) throw lockedError();
    if (!validate()) {
      await lock(reason);
      throw lockedError();
    }
    participants.add(clientId);
    return { state, session: await activated(holder) };
  };

  const protect = async (input, clientId) => {
    const { key = null, current: previous, derivation } = input;
    if (key !== null && !isKey(key)) throw new TypeError('Invalid key');
    if (key !== null && !isDerivation(derivation)) {
      throw new TypeError('Invalid derivation');
    }
    const holder = await required();
    const { keys } = holder;
    if (keys.state === 'locked') {
      throw lockedError();
    }
    if (keys.state === 'unlocked') await checked(keys, previous);
    if (key === null) {
      if (keys.state === 'unprotected') return { state: keys.state };
      await keys.protect(null);
      const id = session?.id ?? '';
      end();
      broadcast({ op: 'rekeyed', id });
      return { state: keys.state, session: null };
    }
    if (keys.state === 'unprotected') {
      const at = now();
      const id = crypto.randomUUID();
      const fields = {
        id,
        key,
        unlockedAt: at,
        lastActivity: at,
        skew0: skew(),
      };
      begin(fields, clientId);
      try {
        await keys.protect(key, { derivation });
      } catch (error) {
        end();
        throw error;
      }
      broadcast({ op: 'unlocked', id });
      return { state: keys.state, session: joined() };
    }
    await keys.protect(key, { derivation });
    if (session === null) throw lockedError();
    session.key = key;
    participants.add(clientId);
    broadcast({ op: 'rekeyed', id: session.id });
    return { state: keys.state, session: joined() };
  };

  const verify = async ({ key }) => {
    const holder = await required();
    throttle();
    if (!isKey(key)) throw new TypeError('An unlock key is required');
    const valid = await holder.keys.verify(key);
    if (valid) await succeeded();
    else await failed();
    return { valid };
  };

  const request = async ({ reason: why }) => {
    const text = typeof why === 'string' ? why.slice(0, 32) : '';
    await lock(text || 'request');
    return {};
  };

  const OPS = { status, unlock, resume, join, lock: request, protect, verify };

  const serial = (task) => {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  };

  const handle = async (event) => {
    const data = event.data ?? {};
    const port = event.ports?.[0] ?? null;
    const client = event.source;
    port?.postMessage({ contract: WORKER_CONTRACT });
    try {
      const op = Object.hasOwn(OPS, data.op) ? OPS[data.op] : null;
      if (!op) throw new TypeError('Unknown session operation');
      if (client?.type !== 'window') {
        throw sessionError('session/client', 'Window clients only');
      }
      await checkParticipants();
      const result = await serial(() => op(data, client.id));
      port?.postMessage({ result });
    } catch (error) {
      const { code = 'session/error', message, retryAt: retry } = error;
      port?.postMessage({ error: { code, message, retryAt: retry } });
    }
  };

  const onChannel = ({ data }) => {
    if (session === null || data?.id !== session.id) return;
    if (data.op === 'activity' && isTime(data.at, now())) {
      session.lastActivity = Math.max(session.lastActivity, data.at);
    } else if (data.op === 'lock') {
      const why = typeof data.reason === 'string' ? data.reason : '';
      lock(why.slice(0, 32) || 'request').catch(report);
    }
  };
  channel.addEventListener('message', onChannel);

  const announce = async () => {
    const windows = await scope.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });
    const message = { type: SESSION_TYPE, op: 'need-resume' };
    for (const client of windows) client.postMessage(message);
  };

  const guard = (service, name) => {
    const served = async (...args) => {
      if (service() === null) return lockedResponse();
      await checkParticipants();
      const running = service();
      return running === null ? lockedResponse() : running[name](...args);
    };
    return served;
  };

  const opened = async (holder) => {
    await refreshPolicy(holder);
    await restoreAttempts(holder);
    const { state } = holder.keys;
    if (state === 'unprotected') {
      end();
      await holder.activate();
      return;
    }
    if (session === null) {
      announce().catch(report);
      return;
    }
    await prune();
    if (validate()) {
      try {
        await holder.keys.unlock(session.key);
        await holder.activate();
        return;
      } catch (error) {
        report(error);
      }
    }
    locked();
  };

  const isLocked = async () => {
    try {
      const holder = await current();
      return holder?.keys.state === 'locked';
    } catch {
      return true;
    }
  };

  return {
    validate,
    handle,
    opened,
    locked,
    isLocked,
    refresh: async () => {
      const holder = await current();
      if (holder) await refreshPolicy(holder);
    },
    touch: () => checkParticipants(),
    guard,
  };
};

export { createWorkerSession };
