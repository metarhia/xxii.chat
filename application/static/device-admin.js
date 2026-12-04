import { createRevoke } from './membership.js';
import { issueCheckpoint, splitEntries } from './checkpoint.js';
import { isDeviceId } from './ids.js';

const REASONS = ['lost', 'compromised', 'retired', 'other'];

const coded = (code) => {
  const error = new Error(code);
  error.code = code;
  return error;
};

const createDeviceAdmin = (options) => {
  const { identity, onChanged = async () => {}, now = Date.now } = options;
  const { targets = async () => [], prune = null } = options;
  const members = () => identity.useMembership((store) => store);

  const certify = async (store, own, keys, revoking) => {
    const events = [];
    for (const target of await targets({ revoking })) {
      for (const part of splitEntries(target.entries)) {
        const { state } = await store.status();
        const made = await issueCheckpoint({
          state,
          issuer: own.deviceId,
          signPrivate: keys.signPrivate,
          scope: target.scope,
          entries: part,
          time: now(),
        });
        const added = await store.submit(made.event.text, { local: true });
        await target.publish(added.eventId, part);
        events.push(added.eventId);
      }
    }
    return events;
  };

  const revoke = async (args) => {
    const { deviceId, reason = 'other' } = args ?? {};
    if (!isDeviceId(deviceId)) throw coded('admin/device');
    if (!REASONS.includes(reason)) throw coded('admin/reason');
    const own = await identity.api.identity();
    const keys = await identity.use((found) => found);
    const store = await members();
    const first = await store.status();
    if (first.state.admin !== own.deviceId) throw coded('admin/not-admin');
    if (deviceId === own.deviceId) throw coded('admin/self');
    if (!first.state.devices.has(deviceId)) throw coded('admin/unknown');
    const checkpoints = await certify(store, own, keys, deviceId);
    const { state } = await store.status();
    const done = await createRevoke({
      state,
      device: deviceId,
      reason,
      issuer: own.deviceId,
      signPrivate: keys.signPrivate,
      time: now(),
    });
    const added = await store.submit(done.text, { local: true });
    await onChanged();
    const { eventId, head, status } = added;
    return { eventId, head, status, checkpoints: checkpoints.length };
  };

  const compact = async () => {
    if (prune === null) throw coded('admin/prune');
    const own = await identity.api.identity();
    const keys = await identity.use((found) => found);
    const store = await members();
    const { state } = await store.status();
    if (state.admin !== own.deviceId) throw coded('admin/not-admin');
    const checkpoints = await certify(store, own, keys);
    await onChanged();
    const scopes = (await targets()).map((target) => target.scope);
    const pruned = [];
    for (const scope of scopes) {
      const done = await prune({ scope });
      pruned.push({ scope, ...done });
    }
    return { checkpoints: checkpoints.length, pruned };
  };

  return { revoke, compact };
};

export { REASONS, createDeviceAdmin };
