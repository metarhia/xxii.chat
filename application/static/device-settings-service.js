import { coded } from './canonical.js';
import { deviceOf } from './account-list.js';
import { isRegistered } from './account-view.js';
import { isDeviceId, randomId } from './ids.js';
import { payloadOf, createCredential, deriveKeys } from './recovery-keys.js';
import { exportPackage, importPackage, rehearse } from './recovery.js';
import { fingerprintOf } from './recovery.js';
import { putOps, removeOps, viewSet } from './personal-merge.js';
import { createLeave, readLeave } from './leave-request.js';
import { planRetire } from './device-gc.js';
import { delay } from './metautil.js';

const LABELS = 'device-labels';
const TRANSFERS = 'admin-transfers';
const LEAVES = 'leave-requests';
const RETIRABLE = ['blocked-contacts', 'drafts'];
const RETIRE_PAGES = 64;
const LEAVE_WAIT_MS = 6000;
const LEAVE_STEP_MS = 150;
const LIMIT = 256;
const NAME_POINTS = 32;

const nameOf = (value) => {
  if (typeof value !== 'string') throw coded('device/name');
  const name = value.normalize('NFC').trim();
  if ([...name].length > NAME_POINTS) throw coded('device/name');
  return name;
};

const offerOf = (item) => {
  if (typeof item.offer !== 'string') return null;
  try {
    return JSON.parse(item.offer);
  } catch {
    return null;
  }
};

const isPresent = (state, deviceId) => {
  const device = deviceOf(state, deviceId);
  return device !== null && device.removed === 0;
};

const createDeviceSettings = (options) => {
  const { identity, personal, writer, report = () => {} } = options;
  const { now = Date.now, pause = delay } = options;
  const current = () => identity.useAccount((store) => store.state());

  const own = async () => {
    const found = await identity.api.identity();
    if (found === null) throw coded('device/no-identity');
    return found;
  };

  const adminContext = async () => {
    const { deviceId } = await own();
    const state = await current();
    if (state.admin !== deviceId) throw coded('admin/not-admin');
    return { deviceId, state };
  };

  const everyItem = async (entity) => {
    const found = [];
    let after;
    for (let page = 0; page < RETIRE_PAGES; page++) {
      const read = await personal.api.query({ entity, limit: LIMIT, after });
      found.push(...read.items);
      if (!read.next) break;
      after = read.next;
    }
    return found;
  };

  const items = async (entity) => {
    if (personal.state().state !== 'ready') return [];
    return everyItem(entity);
  };

  const labels = async () => {
    const state = { [LABELS]: await items(LABELS) };
    const result = {};
    for (const item of viewSet(LABELS, state[LABELS])) {
      if (typeof item.name === 'string') result[item.key] = item.name;
    }
    return result;
  };

  const send = async (ops) => {
    for (const op of ops) await personal.api.mutate(op);
  };

  const rename = async (args) => {
    const { deviceId, name } = args ?? {};
    if (!isDeviceId(deviceId)) throw coded('device/id');
    const label = nameOf(name);
    const state = await current();
    if (!isPresent(state, deviceId)) throw coded('device/unknown');
    const ops = label === '' ? removeOps(LABELS, deviceId) : null;
    await send(ops ?? putOps(LABELS, deviceId, { name: label }));
    return { deviceId, name: label };
  };

  const prepareRecovery = async () => {
    await own();
    const credential = await createCredential();
    const text = await exportPackage(credential.secret);
    const fingerprint = await fingerprintOf(credential.keys.sign.publicKey);
    return { package: text, fingerprint };
  };

  const registerRecovery = async (args) => {
    await adminContext();
    const secret = await importPackage(args?.package);
    try {
      const credential = await deriveKeys(secret);
      const payload = payloadOf(credential);
      const done = await writer.recovery({ payload });
      const fingerprint = await fingerprintOf(credential.sign.publicKey);
      return { fingerprint, eventId: done.eventId };
    } finally {
      secret.fill(0);
    }
  };

  const verifyRecovery = (args) =>
    identity.useAccount(async (store) => {
      const registered = await isRegistered(store);
      const state = store.state();
      const found = await rehearse(args?.package, state, registered);
      const isValid = registered && found.matchesSign && found.matchesEnc;
      return { ...found, isValid };
    });

  const transfersOf = async () => {
    const list = await items(TRANSFERS);
    return viewSet(TRANSFERS, list).map((item) => ({
      item,
      offer: offerOf(item),
    }));
  };

  const outgoingOf = (found, deviceId) =>
    found.filter(({ offer }) => offer?.from === deviceId);

  const drop = async (found) => {
    for (const { item } of found) await send(removeOps(TRANSFERS, item.key));
  };

  const transferView = async () => {
    const { deviceId } = await own();
    const state = await current();
    const found = await transfersOf().catch(() => []);
    const isAdmin = state.admin === deviceId;
    const [outgoing] = isAdmin ? outgoingOf(found, deviceId) : [];
    const incoming = found.find(({ item, offer }) => {
      const isOffered = offer?.to === deviceId && offer.from === state.admin;
      return isOffered && typeof item.accept !== 'string';
    });
    const accepted = typeof outgoing?.item.accept === 'string';
    return {
      outgoing:
        outgoing === undefined
          ? null
          : {
              phase: accepted ? 'accepted' : 'proposed',
              to: outgoing.offer.to,
              transfer: outgoing.item.key,
              accepted,
            },
      incoming:
        incoming === undefined
          ? null
          : { transfer: incoming.item.key, from: incoming.offer.from },
    };
  };

  const proposeTransfer = async (args) => {
    const { to } = args ?? {};
    if (!isDeviceId(to)) throw coded('device/id');
    const { deviceId, state } = await adminContext();
    const device = deviceOf(state, to);
    const isActive = isPresent(state, to) && to !== deviceId;
    if (!isActive) throw coded('transfer/inactive');
    if (device.kind !== 'full') throw coded('transfer/kind');
    await drop(outgoingOf(await transfersOf(), deviceId));
    const transfer = randomId();
    const offer = { userId: state.userId, from: deviceId, to };
    const fields = { offer: JSON.stringify(offer) };
    await send(putOps(TRANSFERS, transfer, fields));
    return { transfer, to };
  };

  const acceptTransfer = async (args) => {
    const { transfer } = args ?? {};
    const { deviceId } = await own();
    const state = await current();
    const found = (await transfersOf()).find(
      ({ item }) => item.key === transfer,
    );
    if (found === undefined) throw coded('transfer/unknown');
    const { offer } = found;
    const isOffered = offer?.to === deviceId && offer.from === state.admin;
    if (!isOffered) throw coded('transfer/stale');
    const accept = await writer.consent();
    await send(putOps(TRANSFERS, transfer, { accept }));
    return { transfer };
  };

  const completeTransfer = async () => {
    const { deviceId } = await own();
    const state = await current();
    const outgoing = outgoingOf(await transfersOf(), deviceId);
    if (state.admin !== deviceId) {
      await drop(outgoing);
      return { phase: 'idle' };
    }
    const [found] = outgoing;
    if (found === undefined) return { phase: 'idle' };
    const pop = found.item.accept;
    if (typeof pop !== 'string') return { phase: 'proposed' };
    const done = await writer.handOver({ to: found.offer.to, pop });
    await drop(outgoing);
    return { phase: 'settled', eventId: done.eventId };
  };

  const cancel = async () => {
    const { deviceId } = await own();
    await drop(outgoingOf(await transfersOf(), deviceId));
    return { phase: 'idle' };
  };

  const relayed = async (id) => {
    const deadline = Date.now() + LEAVE_WAIT_MS;
    while (Date.now() < deadline) {
      if (personal.state().state === 'off') return false;
      const isPending = await personal.isPending(id);
      if (!isPending) return true;
      personal.kick();
      await pause(LEAVE_STEP_MS);
    }
    return false;
  };

  const leave = async () => {
    const found = await own();
    const state = await current();
    if (state.admin === found.deviceId) throw coded('leave/admin');
    if (!isPresent(state, found.deviceId)) throw coded('leave/not-member');
    if (personal.state().state !== 'ready') throw coded('leave/unavailable');
    const keys = await identity.use((value) => value);
    const text = await createLeave({
      userId: found.userId,
      deviceId: found.deviceId,
      signPrivate: keys.signPrivate,
      time: now(),
    });
    const [op] = putOps(LEAVES, found.deviceId, { request: text });
    const done = await personal.api.mutate(op);
    return { requested: true, delivered: await relayed(done.id) };
  };

  const leavesOf = async () => {
    const { deviceId } = await own();
    const state = await current();
    if (state.admin !== deviceId) return [];
    const found = [];
    for (const item of viewSet(LEAVES, await items(LEAVES))) {
      try {
        found.push(await readLeave({ text: item.request, state }));
      } catch {
        continue;
      }
    }
    return found.sort((a, b) => a.time - b.time);
  };

  const dismissLeave = async (args) => {
    const { deviceId } = args ?? {};
    if (!isDeviceId(deviceId)) throw coded('device/id');
    await send(removeOps(LEAVES, deviceId));
    return { deviceId };
  };

  const retire = async () => {
    const context = await adminContext();
    const items = [];
    for (const entity of RETIRABLE) {
      for (const item of await everyItem(entity)) {
        const value = item.value ?? {};
        items.push({ entity, target: item.id, value });
      }
    }
    const { state, deviceId } = context;
    const plan = planRetire({ state, actor: deviceId, items });
    if (plan.ops.length > 0) await personal.api.mutate({ batch: plan.ops });
    return { retired: plan.ops.length, kept: plan.kept.length };
  };

  const overview = async () => {
    const settled = await Promise.allSettled([
      labels(),
      transferView(),
      leavesOf(),
    ]);
    const [found, moving, leaving] = settled;
    if (found.status === 'rejected') report(found.reason);
    return {
      labels: found.status === 'fulfilled' ? found.value : {},
      transfer: moving.status === 'fulfilled' ? moving.value : null,
      leaves: leaving.status === 'fulfilled' ? leaving.value : [],
    };
  };

  const api = {
    overview,
    rename,
    recoveryPrepare: prepareRecovery,
    recoveryRegister: registerRecovery,
    recoveryVerify: verifyRecovery,
    transferPropose: proposeTransfer,
    transferAccept: acceptTransfer,
    transferComplete: completeTransfer,
    transferCancel: cancel,
    leave,
    leaveDismiss: dismissLeave,
    retire,
  };
  return { api };
};

export { createDeviceSettings };
