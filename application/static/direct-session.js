import { createDirectKeys } from './direct-key-service.js';
import {
  chainOf,
  chainTarget,
  deliveredName,
  marksOf,
  opOf,
  readName,
  stateOf,
  targetOf,
  validatorOf,
  ENTITY,
  TYPE,
} from './direct-delivery.js';
import { createWatermarks, isCounter } from './direct-watermarks.js';
import { createMembershipSync } from './membership-sync.js';
import { createPersonalPeers } from './personal-peers.js';
import { createPersonalSync } from './personal-sync.js';
import {
  createEnvelopeQueue,
  createScopeState,
  createWriter,
} from './protected-storage.js';
import { directScope } from './scopes.js';
import { createScopeStore } from './scope-store.js';
import { readProtectedValue } from './protected-records.js';
import { openQuarantine } from './quarantine-store.js';
import { TYPE as RECOVERY } from './recovery-apply.js';
import { FILE_TYPE } from './file-operation.js';
import { directViolation } from './authorship-rules.js';
import { validate as validateChat } from './chat.js';
import { createCertification } from './certification.js';
import {
  ENTITY as SETS,
  assemble,
  mutationsOf,
  readValues,
} from './checkpoint-sets.js';
import { validateDelta } from './personal-registry.js';
import { targetOf as personalTarget } from './personal-merge.js';
import { queueLock } from './queue-lock.js';

const MAX_STATES = 256;
const BATCH_MS = 40;

const createDirectSession = async (options) => {
  const { conversation, personId, userId, deviceId, runtime, keyring } =
    options;
  const { storage, members, peers, validate, transport } = options;
  const {
    isStarter = () => false,
    report = () => {},
    notify = () => {},
  } = options;
  const { onChanged = () => {}, timers, now } = options;
  const { send = async () => false } = options;
  const scope = directScope(conversation);
  const state = createScopeState(storage, userId, `direct/${conversation}`);
  const queue = await createEnvelopeQueue(state);
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const session = { scope, conversation, personId, queue, signal, sync: null };
  const peerMembers = async () => peers.get(personId);
  const resolve = async (id) => {
    if (id === userId) return members();
    return id === personId ? peerMembers() : null;
  };
  const authorities = new Map([
    [userId, createCertification({ members })],
    [personId, createCertification({ members: peerMembers })],
  ]);
  const certified = (header, digest) =>
    authorities.get(header.userId)?.certified(header, digest) ?? false;
  const stored = await state.read('owed');
  const saved = stored ?? {};
  const counters = (found) => {
    const clean = {};
    for (const [id, value] of Object.entries(found ?? {})) {
      if (isCounter(value)) clean[id] = value;
    }
    return clean;
  };
  const marks = createWatermarks(saved.seen);
  const sent = counters(saved.sent);
  const readSent = counters(saved.read);
  const owing = new Set(Array.isArray(saved.owing) ? saved.owing : []);
  const saveOwed = createWriter(() =>
    state.write('owed', {
      seen: marks.export(),
      sent,
      read: readSent,
      owing: [...owing],
    }),
  );
  const kept = await state.read('blocked');
  const held = kept ?? {};
  const { isBlocked = () => false } = options;
  const flags = {
    blocked: held.blocked === true,
    limited: held.limited === true,
  };
  const saveFlags = createWriter(() => state.write('blocked', flags));
  const effective = () => flags.blocked || isBlocked(personId);
  let lastBlocked = effective();
  let isClosed = false;
  let sending = null;
  const receiptWrites = queueLock();
  const changedWhileSending = new Set();
  let batch = null;
  let store = null;

  const keys = createDirectKeys({
    scope,
    userId,
    deviceId,
    runtime,
    keyring,
    members,
    peerMembers,
    queue,
    isStarter,
    mode: () => {
      if (effective()) return 'blocked';
      return flags.limited ? 'limited' : 'open';
    },
  });

  const peerDevices = async () => {
    try {
      const status = await (await peerMembers()).status();
      return new Set(status.state.devices.keys());
    } catch {
      return new Set();
    }
  };

  const closeOutbox = (device, count, from) => {
    const open = store.outbox.list().filter((e) => e.state !== 'applied');
    const found = store.find(new Set(open.map((entry) => entry.opId)));
    for (const [opId, info] of found) {
      if (info.deviceId === device && info.ctr <= count) {
        store.outbox.applied(opId, from);
      }
    }
  };

  const settleReceipt = (delta, header) => {
    const device = chainOf(delta.target);
    if (device === null) {
      const opId = delta.target.slice('receipt:'.length);
      const isDelivered = Object.hasOwn(
        delta.data,
        deliveredName(header.userId),
      );
      const isOpen = store.outbox.get(opId) !== null;
      if (isDelivered && isOpen) store.outbox.applied(opId, header.deviceId);
      return;
    }
    const count = delta.data[deliveredName(header.deviceId)]?.$lww?.value;
    if (isCounter(count)) closeOutbox(device, count, header.deviceId);
  };

  const kick = () => session.sync?.kick();

  const writeReceipt = (device, delivered, read = 0) =>
    receiptWrites(async () => {
      const last = sent[device] ?? 0;
      const mark = Math.max(last, delivered, read);
      const isRead = read > (readSent[device] ?? 0);
      if (mark === last && !isRead) return false;
      const fields = { [deliveredName(deviceId)]: mark };
      if (isRead) fields[readName(deviceId)] = read;
      const target = chainTarget(device);
      await store.commit({ entity: ENTITY, target, fields }, TYPE);
      sent[device] = mark;
      if (isRead) readSent[device] = read;
      return true;
    });

  const schedule = (flush) => {
    if (batch !== null || isClosed) return;
    batch = setTimeout(() => {
      batch = null;
      flush();
    }, BATCH_MS);
  };

  const flushReceipts = async () => {
    if (isClosed || sending !== null) return sending;
    sending = (async () => {
      for (const device of [...owing]) {
        if (isClosed || keys.latest() === null) break;
        changedWhileSending.delete(device);
        const mark = marks.mark(device);
        if (await writeReceipt(device, mark)) kick();
        if (!changedWhileSending.has(device) && !marks.holes(device)) {
          owing.delete(device);
        }
        await saveOwed();
      }
    })()
      .catch(report)
      .finally(() => {
        sending = null;
        if (changedWhileSending.size > 0) {
          changedWhileSending.clear();
          schedule(flushReceipts);
        }
      });
    return sending;
  };

  const onApplied = ({ delta, header }) => {
    if (header.userId === userId) return;
    const isNoted = marks.note(header.deviceId, header.ctr);
    if (header.type === TYPE) {
      settleReceipt(delta, header);
      return;
    }
    if (header.type === FILE_TYPE || !isNoted) return;
    owing.add(header.deviceId);
    saveOwed().catch(report);
    if (sending === null) schedule(flushReceipts);
    else changedWhileSending.add(header.deviceId);
  };

  const authored = async (input) => {
    const { delta, header } = input;
    if (delta.entity === 'attachment') {
      const { chat, author, message, fileId, length, name, mime, checksum } =
        delta.data;
      const sameScope = chat?.$lww?.value === conversation;
      const sameAuthor = author?.$lww?.value === header.userId;
      const sameFile = fileId?.$lww?.value === delta.target;
      const isComplete = message && length && name && mime;
      const isValid = validateChat({ ...delta, entity: 'file' });
      if (!sameScope || !sameAuthor || !sameFile || !isComplete || !isValid) {
        return 'attachment';
      }
      if (checksum !== undefined) return 'attachment';
    }
    const record = await readProtectedValue(
      storage,
      userId,
      scope,
      delta.target,
      delta.entity,
    );
    const found = directViolation({ record, delta, userId: header.userId });
    return found === '' ? validate(input) : found;
  };

  const certifyHistory = async (values = []) => {
    const sets = assemble(values);
    let changed = false;
    for (const authority of authorities.values()) {
      const refreshed = await authority.refresh();
      const added = await authority.addSets(sets);
      changed = changed || refreshed || added > 0;
    }
    return changed;
  };

  const checkpoint = async (input) => {
    const { delta, header, sender } = input;
    if (header.type !== 'delta' || sender.state.admin !== header.deviceId) {
      return 'checkpoint/issuer';
    }
    if (validateDelta(input) !== true) return 'checkpoint/fields';
    const { event, part, on } = delta.data;
    const eventId = event?.$lww?.value;
    const key = `${eventId}-${part?.$lww?.value}`;
    if (
      on?.$lww?.value !== true ||
      delta.target !== personalTarget(SETS, key)
    ) {
      return 'checkpoint/target';
    }
    const store = await resolve(header.userId);
    const known = await store.checkpoints();
    const anchored = known.some(
      (item) => item.eventId === eventId && item.record.payload.scope === scope,
    );
    return anchored || 'checkpoint/unknown';
  };

  const authoredRecord = validatorOf(authored);
  const checked = (input) =>
    input.delta.entity === SETS ? checkpoint(input) : authoredRecord(input);
  const gated = async (input) => {
    const isPeer = input.header.userId === personId;
    if (isPeer && effective() && input.delta.entity !== SETS) return 'blocked';
    return checked(input);
  };

  const vault = await openQuarantine(state);
  store = createScopeStore({
    scope,
    userId,
    deviceId,
    signPrivate: runtime.signPrivate,
    storage,
    keyring,
    state,
    members,
    resolve,
    validate: gated,
    validateHistory: checked,
    restoreHistory: async (values) => {
      await certifyHistory(values);
    },
    now,
    capability: 'send-message',
    types: ['delta', TYPE, FILE_TYPE, RECOVERY],
    certified,
    vault,
    closing: [TYPE],
    onApplied,
  });
  const learnCheckpoints = async (force = false) => {
    if (isClosed) return;
    const history = await readValues(store);
    const changed = await certifyHistory(history);
    if (isClosed || (!force && !changed)) return;
    await store.reconcile(history);
    await store.release();
  };
  store.subscribe((event) => {
    Promise.resolve(onChanged({ conversation, ...event })).catch(report);
    if (event.entities.includes(SETS)) learnCheckpoints().catch(report);
  });

  Object.assign(session, { store, keys });

  const peerSync = createMembershipSync({
    members: peerMembers,
    onLearned: async () => {
      await onChanged({ conversation, entities: [], targets: [], origin: '' });
      await keys.refresh();
      await learnCheckpoints().catch(report);
      await store.retry('head');
      session.sync?.kick();
    },
  });

  session.peerSync = peerSync;

  const exchangePeer = async () => {
    if (transport.history === undefined) return;
    const history = (args) => transport.history({ ...args, user: personId });
    try {
      await peerSync.exchange({ history }, false);
    } catch (error) {
      report(error);
    }
  };

  const membership = createMembershipSync({
    members,
    onLearned: () => session.changed(),
  });

  const sides = [
    { members, membership, push: true },
    { members: peerMembers, membership: peerSync, push: false },
  ];

  const lookup = async (deviceId) => {
    for (const side of sides) {
      const found = await side.members();
      if (!found) continue;
      const { state, conflict } = await found.status();
      if (conflict) continue;
      const device = state.devices.get(deviceId);
      if (device !== undefined) return { perms: device.perms, side };
    }
    return null;
  };

  const meshPeers = createPersonalPeers({
    store,
    keys,
    queue,
    membership,
    members,
    send,
    lookup,
    tag: scope,
    names: ['read-direct', 'store-ciphertext', 'send-message'],
    serving: ['read-direct', 'store-ciphertext'],
    onData: () => session.sync?.kick(),
    report,
    timers,
    now,
  });
  session.mesh = meshPeers;
  session.lookup = lookup;
  store.subscribe(() => {
    Promise.resolve().then(() => meshPeers.announce().catch(report));
  });

  session.changed = async () => {
    await meshPeers.recheck();
    meshPeers.announce().catch(report);
    await keys.refresh();
    await learnCheckpoints().catch(report);
    await store.retry('head');
    session.sync?.kick();
  };

  session.open = async () => {
    await store.open();
    await learnCheckpoints(true);
    session.sync = createPersonalSync({
      store,
      keys,
      queue,
      transport,
      membership,
      extra: exchangePeer,
      isAcking: false,
      state,
      timers,
      now,
      report,
      notify: () => {
        notify(conversation);
        flushReceipts();
      },
    });
    await keys.refresh(true).catch(report);
    await flushReceipts();
    session.sync.start().catch(report);
  };

  session.checkpointTarget = (revoking) => ({
    scope,
    entries: store.applied().filter(({ deviceId }) => deviceId === revoking),
    publish: async (eventId, entries) => {
      signal.throwIfAborted();
      await keys.refresh();
      for (const mutation of mutationsOf(eventId, entries)) {
        signal.throwIfAborted();
        await store.commit(mutation);
      }
      kick();
    },
  });

  session.close = async () => {
    isClosed = true;
    lifetime.abort();
    clearTimeout(batch);
    meshPeers.close();
    await session.sync?.stop();
    await sending;
    await receiptWrites.flush();
    await store.close();
  };

  session.receipts = async (opIds) => {
    const wanted = opIds.filter((opId) => opOf(targetOf(opId)) !== null);
    const slice = wanted.slice(0, MAX_STATES);
    const infos = store.find(new Set(slice));
    const devices = await peerDevices();
    const found = {};
    for (const opId of slice) {
      const info = infos.get(opId);
      const chain = info
        ? await readProtectedValue(
            storage,
            userId,
            scope,
            chainTarget(info.deviceId),
            ENTITY,
          )
        : null;
      const counted = info && marksOf(chain, devices);
      const isRead = info !== undefined && counted.read >= info.ctr;
      const isDelivered = info !== undefined && counted.delivered >= info.ctr;
      const entry = store.outbox.get(opId);
      found[opId] = stateOf({ entry, delivered: isDelivered, read: isRead });
    }
    return found;
  };

  session.markRead = async (opIds) => {
    const wanted = opIds.filter((opId) => opOf(targetOf(opId)) !== null);
    const infos = store.find(new Set(wanted.slice(0, MAX_STATES)));
    const devices = await peerDevices();
    const latest = new Map();
    for (const { deviceId: device, ctr } of infos.values()) {
      if (!devices.has(device)) continue;
      latest.set(device, Math.max(latest.get(device) ?? 0, ctr));
    }
    for (const [device, ctr] of latest) {
      if (await writeReceipt(device, 0, ctr)) await saveOwed();
    }
  };

  session.syncBlock = async () => {
    const now = effective();
    if (now === lastBlocked) return false;
    lastBlocked = now;
    if (now) flags.limited = true;
    await saveFlags();
    await keys.rotate();
    kick();
    return true;
  };

  session.setBlocked = async (value) => {
    flags.blocked = value;
    return session.syncBlock();
  };

  session.isBlocked = effective;

  session.flush = flushReceipts;
  return session;
};

export { createDirectSession };
