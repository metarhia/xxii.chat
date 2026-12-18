import { b64u } from './canonical.js';
import { productId, productData } from './storage-schema.js';
import { eventIdOf, startState } from './account-list.js';
import { deviceIdOf, isUserId, isRandomId } from './ids.js';

const ENTITY = 'installation';
const SCOPE = 'local:installation';
const OWNER = 'device';
const IDENTITY_LOCK = 'xxii:identity';
const installationId = () => productId(ENTITY, SCOPE, OWNER);

const deny = (code, reason, cause) => {
  const error = new Error(`${code}: ${reason}`, { cause });
  error.code = code;
  error.reason = reason;
  throw error;
};

const saveInstallation = async (store, data, revision) => {
  const id = installationId();
  const result = await store.set(id, productData(ENTITY, OWNER, data), {
    entity: ENTITY,
    scope: SCOPE,
    revision,
  });
  if (!result) deny('identity/changed', 'concurrent publication');
  return result;
};

const validEnrollment = async (value) => {
  const userId = await eventIdOf(value?.genesis).catch(() => '');
  if (
    !value ||
    !['merge', 'replace'].includes(value.policy) ||
    !isRandomId(value.id) ||
    !isUserId(value.from) ||
    !Number.isSafeInteger(value.at) ||
    value.at < 0 ||
    userId !== value.userId
  ) {
    deny('identity/corrupt', 'enrollment');
  }
  return value;
};

const pairNames = (keyset) => {
  if (typeof keyset !== 'string' || !/^[0-9a-f-]{36}$/.test(keyset)) {
    deny('identity/corrupt', 'keyset');
  }
  return [`device-${keyset}-sign`, `device-${keyset}-agree`];
};

const deviceKeys = async (store, state) => {
  const [signName, agreeName] = pairNames(state.keyset);
  const options = { signal: store.keys.session.signal };
  const get = (name, type) =>
    state.phase === 'creating'
      ? store.keys.loadOrCreate(name, type, options)
      : store.keys.load(name, options);
  const [sign, agree] = await Promise.all([
    get(signName, 'ed25519'),
    get(agreeName, 'x25519'),
  ]).catch((error) => {
    if (state.phase === 'ready' && error.code !== 'ELOCKED') {
      deny('identity/corrupt', 'invalid device key', error);
    }
    throw error;
  });
  if (!sign || !agree) deny('identity/lost', 'missing device key');
  if (sign.purpose !== 'ed25519' || agree.purpose !== 'x25519') {
    deny('identity/corrupt', 'wrong key purpose');
  }
  const raw = async (pair) =>
    new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const [signPublic, encPublic] = await Promise.all([raw(sign), raw(agree)]);
  return {
    deviceId: await deviceIdOf(signPublic),
    signPublic,
    encPublic,
    get signPrivate() {
      return sign.privateKey;
    },
    get encPrivate() {
      return agree.privateKey;
    },
  };
};

const openLocked = async (env, makeGenesis, reset) => {
  const { storage } = env;
  const id = installationId();
  const previous = await storage.readRecord(id);
  let state = previous?.data;
  let revision = previous?.revision ?? null;
  if (!state || reset) {
    if (
      !reset &&
      (await storage.keys.list()).some((key) => key.startsWith('device-'))
    ) {
      deny('identity/lost', 'missing installation record');
    }
    const retired = state?.retired ?? [];
    const cleanup = state?.cleanup ?? [];
    if (reset && state?.keyset) cleanup.push(state.keyset);
    if (reset && state?.deviceId) retired.push(state.deviceId);
    state = {
      phase: 'creating',
      keyset: crypto.randomUUID(),
      createdAt: Date.now(),
      retired,
      cleanup,
    };
    revision = await saveInstallation(storage, state, revision);
  }
  if (state.phase !== 'creating' && state.phase !== 'ready') {
    deny('identity/corrupt', 'phase');
  }
  if (
    !Array.isArray(state.retired) ||
    !Array.isArray(state.cleanup) ||
    state.cleanup.includes(state.keyset)
  ) {
    deny('identity/corrupt', 'retirement');
  }
  const keys = await deviceKeys(storage, state);
  const isNew = state.phase === 'creating';
  if (state.retired.includes(keys.deviceId)) {
    deny('identity/corrupt', 'retired key');
  }
  if (isNew) {
    const genesisText = await makeGenesis(keys);
    const persisted = env.persist
      ? await env.persist().then(
          (ok) => (ok ? 'granted' : 'denied'),
          () => 'error',
        )
      : 'unsupported';
    state = {
      ...state,
      phase: 'ready',
      deviceId: keys.deviceId,
      genesisText,
      persisted,
      enrollment: null,
    };
    revision = await saveInstallation(storage, state, revision);
  }
  if (state.cleanup.length) {
    for (const keyset of state.cleanup) {
      for (const name of pairNames(keyset)) await storage.keys.remove(name);
    }
    state = { ...state, cleanup: [] };
    await saveInstallation(storage, state, revision);
  }
  const { genesisText, enrollment, persisted, createdAt } = state;
  const own = await startState(genesisText);
  const [device] = own.state.devices;
  if (
    keys.deviceId !== device.deviceId ||
    keys.deviceId !== state.deviceId ||
    b64u(keys.encPublic) !== device.enc ||
    b64u(keys.signPublic) !== device.sign
  ) {
    deny('identity/corrupt', 'genesis key mismatch');
  }
  if (enrollment !== null) await validEnrollment(enrollment);
  return {
    keys,
    isNew,
    persisted,
    createdAt,
    genesisText,
    enrollment,
    userId: own.eventId,
    name: device.name,
  };
};

const withInstallation = async (env, make, reset) => {
  if (!env?.locks?.request || !env.storage?.keys) {
    deny('identity/unavailable', 'storage');
  }
  try {
    return await env.locks.request(IDENTITY_LOCK, () =>
      openLocked(env, make, reset),
    );
  } catch (error) {
    if (error.code?.startsWith('identity/')) throw error;
    if (error.code === 'ELOCKED') deny('identity/locked', 'storage', error);
    if (
      error.code === 'ECORRUPT' ||
      error.code === 'EKEY' ||
      error.code?.startsWith('account/') ||
      error.code?.startsWith('canonical/')
    ) {
      deny('identity/corrupt', 'installation', error);
    }
    throw error;
  }
};

const openIdentity = (env, make) => withInstallation(env, make, false);
const resetIdentity = (env, make) => withInstallation(env, make, true);

const saveEnrollment = (env, fields) =>
  env.locks.request(IDENTITY_LOCK, async () => {
    const found = await env.storage.readRecord(installationId());
    if (found?.data.phase !== 'ready') deny('identity/lost', 'installation');
    const { data, revision } = found;
    const own = await eventIdOf(data.genesisText);
    const current = data.enrollment?.userId ?? own;
    if (current !== fields.from) deny('identity/changed', 'enrollment source');
    const enrollment = await validEnrollment({ ...fields, at: Date.now() });
    await saveInstallation(env.storage, { ...data, enrollment }, revision);
    return enrollment;
  });

export { openIdentity, resetIdentity, saveEnrollment };
