import { presetOf } from './permissions.js';

const byOrder = (a, b) => {
  if (a.since !== b.since) return a.since - b.since;
  return a.deviceId < b.deviceId ? -1 : 1;
};

const deviceView = (state, entry) => ({
  deviceId: entry.deviceId,
  name: entry.descriptor.name,
  kind: entry.descriptor.kind,
  perms: entry.perms.slice(),
  preset: presetOf(entry.perms),
  admin: state.admin === entry.deviceId,
  since: entry.since,
  history: entry.history ?? null,
});

const conflictView = (conflict) => {
  if (conflict === null) return null;
  const { kind, at, gen, events, tips } = conflict;
  return { kind, at, gen, events: events.slice(), tips: tips.slice() };
};

const viewOf = (status) => {
  const { state } = status;
  const devices = [...state.devices.values()].sort(byOrder);
  return {
    userId: status.userId,
    head: status.head,
    gen: status.gen,
    seq: status.seq,
    count: status.count,
    epoch: state.epoch,
    admin: state.admin,
    devices: devices.map((entry) => deviceView(state, entry)),
    revoked: [...state.revoked].sort(),
    recovery: {
      registered: state.recovery !== null,
      serial: state.recoverySerial,
    },
    conflict: conflictView(status.conflict),
    orphans: status.orphans.slice(),
    pending: status.pending === null ? null : status.pending.phase,
    relinquished: status.relinquished,
    mutable: status.mutable,
    distribution: status.distribution,
  };
};

export { viewOf };
