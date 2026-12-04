import { createPermissions, createRotateRecovery } from './membership.js';
import { checkOffer, signAccept } from './membership.js';
import { isDeviceId, randomId } from './ids.js';
import { PRESETS } from './permissions.js';
import { payloadOf, createCredential, deriveKeys } from './recovery-keys.js';
import { exportPackage, importPackage, rehearse } from './recovery.js';
import { fingerprintOf } from './recovery.js';
import { putOps, removeOps, viewSet } from './personal-merge.js';
import { reducesReadAccess } from './devices-view.js';
import { createLeave, readLeave } from './leave-request.js';
import { planRetire } from './device-gc.js';
import { startTransfer, recordAcceptance } from './admin-transfer.js';
import { commitTransfer, settleTransfer } from './admin-transfer.js';
import { cancelTransfer, resumeTransfer } from './admin-transfer.js';

const LABELS = 'device-labels';
const TRANSFERS = 'admin-transfers';
const LEAVES = 'leave-requests';
const RETIRABLE = ['blocked-contacts', 'read-marks', 'drafts'];
const RETIRE_PAGES = 64;
const LEAVE_WAIT_MS = 6000;
const LEAVE_STEP_MS = 150;
const LIMIT = 256;
const NAME_POINTS = 32;
const CHANGEABLE = ['interactive', 'storage', 'relay'];

const coded = (code) => {
  const error = new Error(code);
  error.code = code;
  return error;
};

const nameOf = (value) => {
  if (typeof value !== 'string') throw coded('device/name');
  const name = value.normalize('NFC').trim();
  if ([...name].length > NAME_POINTS) throw coded('device/name');
  return name;
};

const parseJson = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    throw coded('transfer/offer');
  }
};

const offerOf = (item) => {
  if (typeof item.offer !== 'string') return null;
  try {
    return JSON.parse(item.offer);
  } catch {
    return null;
  }
};

const createDeviceSettings = (options) => {
  const {
    identity,
    personal,
    direct = null,
    onChanged = async () => {},
  } = options;
  const { now = Date.now, report = () => {} } = options;
  const { pause = (ms) => new Promise((done) => setTimeout(done, ms)) } =
    options;
  const members = () => identity.useMembership((store) => store);

  const own = async () => {
    const found = await identity.api.identity();
    if (found === null) throw coded('device/no-identity');
    return found;
  };

  const adminContext = async () => {
    const { deviceId } = await own();
    const store = await members();
    const status = await store.status();
    const { state } = status;
    if (state.admin !== deviceId) throw coded('admin/not-admin');
    if (!status.mutable) throw coded('admin/blocked');
    const keys = await identity.use((found) => found);
    return { deviceId, store, state, keys };
  };

  const items = async (entity) => {
    if (personal.state().state !== 'ready') return [];
    const read = await personal.api.query({ entity, limit: LIMIT });
    return read.items;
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
    const { state } = await (await members()).status();
    if (!state.devices.has(deviceId)) throw coded('device/unknown');
    const ops = label === '' ? removeOps(LABELS, deviceId) : null;
    await send(ops ?? putOps(LABELS, deviceId, { name: label }));
    return { deviceId, name: label };
  };

  const permissions = async (args) => {
    const { deviceId, preset } = args ?? {};
    if (!isDeviceId(deviceId)) throw coded('device/id');
    if (!CHANGEABLE.includes(preset)) throw coded('device/preset');
    const context = await adminContext();
    const { state, store, keys } = context;
    if (deviceId === state.admin) throw coded('device/admin');
    const entry = state.devices.get(deviceId);
    if (entry === undefined) throw coded('device/unknown');
    const perms = PRESETS.get(preset).slice();
    const done = await createPermissions({
      state,
      device: deviceId,
      perms,
      issuer: context.deviceId,
      signPrivate: keys.signPrivate,
      time: now(),
    });
    const added = await store.submit(done.text, { local: true });
    await onChanged();
    const rotated = reducesReadAccess(entry.perms, perms);
    return { eventId: added.eventId, status: added.status, rotated };
  };

  const prepareRecovery = async () => {
    await own();
    const credential = await createCredential();
    const text = await exportPackage(credential.secret);
    const fingerprint = await fingerprintOf(credential.keys.sign.publicKey);
    return { package: text, fingerprint };
  };

  const registerRecovery = async (args) => {
    const context = await adminContext();
    const secret = await importPackage(args?.package);
    const credential = await deriveKeys(secret);
    const done = await createRotateRecovery({
      state: context.state,
      recovery: payloadOf(credential),
      issuer: context.deviceId,
      signPrivate: context.keys.signPrivate,
      time: now(),
    });
    const added = await context.store.submit(done.text, { local: true });
    await onChanged();
    const fingerprint = await fingerprintOf(credential.sign.publicKey);
    return { fingerprint, status: added.status };
  };

  const verifyRecovery = async (args) => {
    const { state } = await (await members()).status();
    const found = await rehearse(args?.package, state);
    const isValid = found.registered && found.matchesSign && found.matchesEnc;
    return { ...found, isValid };
  };

  const transfersOf = async () => {
    const list = await items(TRANSFERS);
    return viewSet(TRANSFERS, list);
  };

  const transferView = async () => {
    const { deviceId } = await own();
    const store = await members();
    const status = await store.status();
    const found = await transfersOf().catch(() => []);
    const outgoing = status.pending;
    const incoming = found.find((item) => {
      const offer = offerOf(item);
      if (offer === null) return false;
      return offer.to === deviceId && offer.from === status.state.admin;
    });
    return {
      outgoing:
        outgoing === null
          ? null
          : {
              phase: outgoing.phase,
              to: outgoing.to ?? null,
              transfer: outgoing.transfer ?? null,
              accepted: outgoing.phase === 'accepted',
            },
      incoming:
        incoming === undefined
          ? null
          : { transfer: incoming.key, from: offerOf(incoming).from },
    };
  };

  const proposeTransfer = async (args) => {
    const { to } = args ?? {};
    if (!isDeviceId(to)) throw coded('device/id');
    const context = await adminContext();
    const entry = context.state.devices.get(to);
    if (entry === undefined) throw coded('transfer/inactive');
    if (!entry.perms.includes('write-personal')) throw coded('transfer/perms');
    const offer = await startTransfer({
      store: context.store,
      deviceId: context.deviceId,
      to,
      transfer: randomId(),
    });
    const fields = { offer: JSON.stringify(offer) };
    await send(putOps(TRANSFERS, offer.transfer, fields)).catch(
      async (error) => {
        await cancelTransfer(context.store);
        throw error;
      },
    );
    return { transfer: offer.transfer, to };
  };

  const acceptTransfer = async (args) => {
    const { transfer } = args ?? {};
    const { deviceId } = await own();
    const store = await members();
    const { state } = await store.status();
    const found = (await transfersOf()).find((item) => item.key === transfer);
    if (found === undefined) throw coded('transfer/unknown');
    const offer = parseJson(found.offer);
    checkOffer(state, offer, deviceId);
    const keys = await identity.use((value) => value);
    const accept = await signAccept(keys.signPrivate, offer);
    await send(putOps(TRANSFERS, transfer, { accept }));
    return { transfer };
  };

  const completeTransfer = async () => {
    const context = await adminContext().catch((error) => {
      if (error.code === 'admin/not-admin') return null;
      throw error;
    });
    if (context === null) return { phase: 'idle' };
    const { store, keys } = context;
    const { pending } = await store.status();
    if (pending === null) return { phase: 'idle' };
    if (pending.phase === 'committed') {
      const progress = await resumeTransfer(store);
      await settleTransfer({ store, eventId: progress.eventId });
      await onChanged();
      return { phase: 'settled' };
    }
    const list = await transfersOf();
    const found = list.find((item) => item.key === pending.transfer);
    if (pending.phase === 'proposed') {
      if (typeof found?.accept !== 'string') return { phase: 'proposed' };
      const acceptance = { transfer: pending.transfer, accept: found.accept };
      await recordAcceptance({ store, acceptance });
    }
    const done = await commitTransfer({
      store,
      deviceId: context.deviceId,
      signPrivate: keys.signPrivate,
      time: now(),
    });
    await settleTransfer({ store, eventId: done.eventId });
    await onChanged();
    return { phase: 'settled', eventId: done.eventId };
  };

  const cancel = async () => {
    const store = await members();
    await cancelTransfer(store);
    return { phase: 'idle' };
  };

  const relayed = async (opId) => {
    const deadline = Date.now() + LEAVE_WAIT_MS;
    while (Date.now() < deadline) {
      const active = personal.active();
      if (active === null) return false;
      const view = active.store.outbox.get(opId);
      if (view !== null && ['relayed', 'applied'].includes(view.state)) {
        return true;
      }
      active.sync?.kick();
      await pause(LEAVE_STEP_MS);
    }
    return false;
  };

  const leave = async () => {
    const found = await own();
    const store = await members();
    const { state, head } = await store.status();
    if (state.admin === found.deviceId) throw coded('leave/admin');
    if (!state.devices.has(found.deviceId)) throw coded('leave/not-member');
    if (personal.state().state !== 'ready') throw coded('leave/unavailable');
    const keys = await identity.use((value) => value);
    const text = await createLeave({
      userId: found.userId,
      deviceId: found.deviceId,
      head,
      signPrivate: keys.signPrivate,
      time: now(),
    });
    const [op] = putOps(LEAVES, found.deviceId, { request: text });
    const done = await personal.api.mutate(op);
    return { requested: true, delivered: await relayed(done.opId) };
  };

  const leavesOf = async () => {
    const { deviceId } = await own();
    const store = await members();
    const { state } = await store.status();
    if (state.admin !== deviceId) return [];
    const found = [];
    for (const item of viewSet(LEAVES, await items(LEAVES))) {
      try {
        const read = await readLeave({ text: item.request, store });
        if (state.devices.has(read.deviceId)) found.push(read);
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

  const quarantineOf = () => {
    const active = personal.active();
    const sessions = direct?.active()?.sessions.values() ?? [];
    const items = active?.store.held?.() ?? [];
    for (const { store } of sessions) items.push(...store.held());
    return { wired: active !== null || direct !== null, items };
  };

  const scopeOf = (scope) => {
    const own = personal.active();
    if (own !== null && (scope === undefined || own.store.scope === scope)) {
      return own;
    }
    for (const session of direct?.active()?.sessions.values() ?? []) {
      if (session.scope === scope) return session;
    }
    throw coded('quarantine/unavailable');
  };

  const heldInspect = (args) =>
    scopeOf(args?.scope).store.inspect(String(args?.id));

  const heldDiscard = (args) =>
    scopeOf(args?.scope).store.discard(String(args?.id));

  const heldReapply = async (args) => {
    const { id, scope, destructive = false } = args ?? {};
    const { store, sync } = scopeOf(scope);
    const confirm = { user: true, destructive: destructive === true };
    const done = await store.reapply(String(id), confirm);
    if (!done.ok) throw coded(done.code);
    sync?.kick();
    return done;
  };

  const peersOf = () => {
    const active = personal.active();
    if (active === null) return [];
    return active.peers.state().map(({ deviceId, last }) => ({
      deviceId,
      last: Number.isFinite(last) ? last : 0,
    }));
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
      peers: peersOf(),
      quarantine: quarantineOf(),
      transfer: moving.status === 'fulfilled' ? moving.value : null,
      leaves: leaving.status === 'fulfilled' ? leaving.value : [],
    };
  };

  const api = {
    overview,
    rename,
    permissions,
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
    heldInspect,
    heldDiscard,
    heldReapply,
  };
  return { api };
};

export { LABELS, TRANSFERS, CHANGEABLE, createDeviceSettings };
