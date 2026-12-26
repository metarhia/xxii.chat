import { readEvent } from './account-list.js';

const byAdded = (a, b) => {
  if (a.added !== b.added) return a.added - b.added;
  return a.deviceId < b.deviceId ? -1 : 1;
};

const deviceView = (state, device) => ({
  deviceId: device.deviceId,
  name: device.name,
  kind: device.kind,
  admin: state.admin === device.deviceId,
  since: device.added,
});

const isRegistered = async (store) => {
  const [genesis] = store.texts();
  const { record } = await readEvent(genesis);
  return record.recovery.sign !== store.state().recovery.sign;
};

const viewOf = async (store) => {
  const state = store.state();
  const present = state.devices.filter((device) => device.removed === 0);
  const removed = state.devices.filter((device) => device.removed !== 0);
  const registered = await isRegistered(store);
  return {
    userId: state.userId,
    head: state.head,
    seq: state.seq,
    number: state.number,
    admin: state.admin,
    devices: present.toSorted(byAdded).map((d) => deviceView(state, d)),
    removed: removed.map((device) => device.deviceId).toSorted(),
    recovery: { registered },
  };
};

export { byAdded, isRegistered, viewOf };
