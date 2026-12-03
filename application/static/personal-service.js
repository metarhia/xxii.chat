import { fail } from './canonical.js';
import { validateRules } from './personal-rules.js';
import { createKeyring } from './keyring.js';
import { createPersonalKeys } from './personal-keys.js';
import { createMembershipSync } from './membership-sync.js';
import { createPersonalPeers } from './personal-peers.js';
import { createPersonalSync } from './personal-sync.js';
import { createScopeStore, TYPE } from './scope-store.js';
import { personalScope } from './scopes.js';
import { FILE_TYPE } from './file-operation.js';
import { TYPE as RECOVERY } from './recovery-apply.js';
import { createCertification } from './certification.js';
import { assemble, readValues } from './checkpoint-sets.js';
import { mutationsOf, ENTITY as SETS } from './checkpoint-sets.js';
import { openQuarantine } from './quarantine-store.js';
import {
  createEnvelopeQueue,
  createKeyringFiles,
  createStateFiles,
  holdLock,
} from './protected-storage.js';

const LOCK_PREFIX = 'xxii:personal:';
const MAX_BATCH = 256;

const ENTITY = /^[a-z][a-z0-9-]{0,31}$/;

const defaultValidate = ({ delta }) => ENTITY.test(delta.entity) || 'entity';

const isRecord = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const deltaOf = (mutation) => {
  if (!isRecord(mutation) || !isRecord(mutation.fields)) fail('personal/shape');
  const { entity, target, fields } = mutation;
  const data = {};
  for (const name of Object.keys(fields)) {
    if (fields[name] === undefined) fail('personal/shape');
    data[name] = { $lww: { value: fields[name] } };
  }
  return { entity, target, data };
};

const createPersonalService = (options) => {
  const { identity, locks, files, openReplica } = options;
  const { validate = validateRules, broadcast = () => {} } = options;
  const { report = () => {}, transport = null, timers, now } = options;
  const { sendPeer = async () => false, onDenied = () => {} } = options;
  const { initialSync = 'replay', isPaused = async () => false } = options;
  let status = { state: 'off', code: '' };
  let active = null;
  let started = null;
  let tail = Promise.resolve();
  let reachable = [];

  const view = () => {
    if (active === null) return { ...status };
    const { store } = active;
    const statusOfSync = active.sync?.state();
    const sync = active.paused ? { state: 'paused' } : statusOfSync;
    return {
      ...status,
      scope: store.scope,
      userId: store.userId,
      deviceId: store.deviceId,
      cursor: store.cursor(statusOfSync?.source),
      keys: active.keys.state(),
      sync: sync ?? null,
      queued: active.queue.size(),
      ...store.stats(),
    };
  };

  const publish = (next) => {
    status = next;
    broadcast('personal/state', view());
  };

  const serial = (task) => {
    const next = tail.then(task, task);
    tail = next.catch(() => {});
    return next;
  };

  const ready = (expected) => {
    if (status.state !== 'ready' || active === null) {
      fail(status.code || `personal/${status.state}`);
    }
    if (expected !== undefined) {
      const { scope, deviceId } = active.store;
      if (expected?.scope !== scope || expected.deviceId !== deviceId) {
        fail('personal/changed');
      }
    }
    return active;
  };

  const settle = async ({ store, certification }) => {
    const history = await readValues(store);
    await certification.refresh();
    await certification.addSets(assemble(history));
    await store.reconcile(history);
    await store.release();
  };

  const mayRead = (state, deviceId) =>
    state.devices.get(deviceId)?.perms.includes('read-personal') === true;

  async function membershipChanged() {
    const current = active;
    if (current === null) {
      if (status.state === 'no-access') restart().catch(report);
      return null;
    }
    const { state } = await identity.useMembership((members) =>
      members.status(),
    );
    if (active !== current) return null;
    if (!mayRead(state, current.store.deviceId)) {
      current.lifetime.abort();
      publish({ state: 'no-access', code: 'personal/no-access' });
      restart().catch(report);
      return null;
    }
    const { store, keys, peers, sync } = current;
    const result = await keys.refresh();
    await store.retry('head');
    await settle(current);
    if (active !== current) return result;
    if (result.rotated !== null || result.envelopes > 0) publish(status);
    await peers.recheck();
    if (active === current) {
      peers.announce().catch(report);
      sync?.kick();
    }
    return result;
  }

  const build = async (published) => {
    const { userId, deviceId } = published;
    const members = () => identity.useMembership(async (store) => store);
    const { state } = await (await members()).status();
    if (!mayRead(state, deviceId)) {
      publish({ state: 'no-access', code: 'personal/no-access' });
      return;
    }
    const release = await holdLock(locks, LOCK_PREFIX + userId);
    try {
      const { keys: keyStore, state: stateStore } = files();
      const keyFiles = createKeyringFiles(keyStore);
      const records = await keyFiles.load();
      const keyring = createKeyring({ records, ...keyFiles });
      const replica = await openReplica(userId);
      const runtime = await identity.use(async (keys) => keys);
      const state = createStateFiles(stateStore, userId);
      const paused = await isPaused(userId);
      const queue = await createEnvelopeQueue(state);
      const keys = createPersonalKeys({
        userId,
        deviceId,
        runtime,
        keyring,
        members,
        queue,
        onAccepted: () => {
          if (active?.keys === keys) publish(status);
        },
      });
      const certification = createCertification({ members });
      await certification.refresh();
      const vault = await openQuarantine(state);
      const store = createScopeStore({
        scope: personalScope(userId),
        types: [TYPE, FILE_TYPE, RECOVERY],
        userId,
        deviceId,
        certified: certification.certified,
        restoreHistory: async (values = []) => {
          await certification.addSets(assemble(values));
        },
        vault,
        signPrivate: runtime.signPrivate,
        replica,
        keyring,
        state,
        members,
        validate,
        now,
      });
      store.subscribe((event) => broadcast('personal/changed', event));
      await store.open();
      store.subscribe((event) => {
        if (!event.entities.includes(SETS) || active === null) return;
        const running = active;
        const task = async () => {
          const history = await readValues(running.store);
          const learned = await certification.addSets(assemble(history));
          if (learned === 0) return;
          await running.store.reconcile(history);
          await running.store.release();
        };
        task().catch(report);
      });
      const membership = createMembershipSync({
        members,
        onLearned: () => membershipChanged(),
      });
      const sync =
        transport === null
          ? null
          : createPersonalSync({
              store,
              keys,
              queue,
              transport,
              membership,
              state,
              timers,
              now,
              report,
              notify: () => {
                if (active?.store === store) publish(status);
              },
            });
      const peers = createPersonalPeers({
        store,
        keys,
        queue,
        membership,
        members,
        send: (...args) =>
          active?.store === store && !active.paused && sendPeer(...args),
        onData: () => sync?.kick(),
        onDenied,
        initial: initialSync,
        report,
        timers,
        now,
      });
      let isScheduled = false;
      store.subscribe(() => {
        if (isScheduled) return;
        isScheduled = true;
        Promise.resolve().then(() => {
          isScheduled = false;
          peers.announce().catch(report);
        });
      });
      active = {
        store,
        keyring,
        runtime,
        release,
        replica,
        certification,
        lifetime: new AbortController(),
        paused,
        vault,
        keys,
        queue,
        sync,
        membership,
        peers,
      };
      publish({ state: 'ready', code: '' });
      await keys.refresh(true).catch(report);
      publish(status);
      if (!paused) {
        await devices(reachable);
        sync?.start().catch(report);
      }
    } catch (error) {
      release();
      throw error;
    }
  };

  const boot = async () => {
    publish({ state: 'starting', code: '' });
    try {
      await identity.start();
      const { state, code } = identity.snapshot();
      if (state !== 'ready') {
        publish({ state: 'unavailable', code: code || 'identity/off' });
        return;
      }
      await build(await identity.api.identity());
    } catch (error) {
      report(error);
      active = null;
      publish({ state: 'failed', code: error?.code ?? 'personal/error' });
    }
  };

  const start = () => {
    started ??= serial(boot);
    return started;
  };

  const stop = async () => {
    const closing = active;
    active = null;
    started = null;
    if (closing === null) return;
    closing.lifetime.abort();
    publish({ state: 'off', code: '' });
    try {
      closing.peers.close();
      await closing.sync?.stop();
    } finally {
      try {
        await closing.store.close();
      } finally {
        closing.release();
      }
    }
  };

  function restart() {
    return serial(async () => {
      await stop();
      started = boot();
      return started;
    });
  }

  const api = {
    state: async () => view(),
    query: async (args) => ready(args?.expected).store.query(args),
    mutate: async (args) => {
      const current = ready(args?.expected);
      const { store, keys } = current;
      const list =
        isRecord(args) && Array.isArray(args.batch) ? args.batch : null;
      const mutations = list ?? [args];
      if (mutations.length === 0 || mutations.length > MAX_BATCH) {
        fail('personal/shape');
      }
      for (const mutation of mutations) {
        const verdict = await validate({ delta: deltaOf(mutation) });
        if (verdict !== true) fail('personal/invalid');
      }
      await keys.refresh();
      const done = [];
      for (const mutation of mutations) {
        if (active !== current) fail('personal/changed');
        done.push(await store.commit(mutation));
      }
      if (active === current) current.sync?.kick();
      return list === null ? done[0] : done;
    },
  };

  const reconnected = async () => active?.sync?.reconnected();

  const fillMissing = async (mutation, expected, options = {}) => {
    const current = ready(expected);
    const { store, keys } = current;
    const verdict = await validate({ delta: deltaOf(mutation) });
    if (verdict !== true) fail('personal/invalid');
    await keys.refresh();
    const confirm = async () => {
      const own = await identity.api.identity();
      const enrollment = expected?.enrollment;
      if (
        active !== current ||
        current.lifetime.signal.aborted ||
        own?.userId !== store.userId ||
        own.deviceId !== store.deviceId
      ) {
        fail('personal/changed');
      }
      if (
        enrollment &&
        (own.enrolled?.policy !== 'merge' ||
          own.enrolled.id !== enrollment.id ||
          own.enrolled.from !== enrollment.from)
      ) {
        fail('personal/changed');
      }
    };
    const done = await store.fillMissing(mutation, { ...options, confirm });
    if (active === current && done.state === 'committed') current.sync?.kick();
    return done;
  };

  const checkpointTargets = async () => {
    if (status.state !== 'ready' || active === null) return [];
    const { store, keys } = active;
    const publish = async (eventId, entries) => {
      await keys.refresh();
      for (const mutation of mutationsOf(eventId, entries)) {
        await store.commit(mutation);
      }
      active?.sync?.kick();
    };
    return [{ scope: store.scope, entries: store.applied(), publish }];
  };

  async function devices(list) {
    reachable = list;
    if (status.state !== 'ready' || !active || active.paused) return;
    const { peers } = active;
    const wanted = new Set(list);
    for (const { deviceId } of peers.state()) {
      if (!wanted.has(deviceId)) peers.detach(deviceId);
    }
    for (const deviceId of wanted) await peers.attach(deviceId);
  }

  const frame = async (deviceId, text) => {
    if (status.state !== 'ready' || !active || active.paused) return false;
    return active.peers.receive(deviceId, text);
  };

  const setPaused = (paused, expected) =>
    serial(async () => {
      const current = ready(expected);
      if (current.paused === paused) return;
      current.paused = paused;
      if (paused) {
        for (const { deviceId } of current.peers.state()) {
          current.peers.detach(deviceId);
        }
        await current.sync?.stop();
      } else {
        await devices(reachable);
        current.sync?.start().catch(report);
      }
      if (active === current) publish(status);
    });

  return {
    api,
    setPaused,
    start,
    stop,
    restart,
    membershipChanged,
    reconnected,
    fillMissing,
    checkpointTargets,
    devices,
    frame,
    state: view,
    active: () => active,
  };
};

export { LOCK_PREFIX, defaultValidate, createPersonalService };
