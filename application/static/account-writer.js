import { coded } from './canonical.js';
import { deviceOf, signPop } from './account-list.js';
import { createAdd, createRemove } from './account-list.js';
import { createAdmin, createRecovery } from './account-list.js';
import { createSeeds } from './account-seeds.js';
import { isDeviceId } from './ids.js';

const LOST = 'entry/prior';
const RESENDS = 3;

const pairOf = (keys) => ({
  privateKey: keys.encPrivate,
  publicKey: keys.encPublic,
});

const isPresent = (device) => device !== null && device.removed === 0;

const createAccountWriter = (options) => {
  const { identity, append, onChanged = async () => {} } = options;
  let busy = false;

  const currentSeed = async (store, keys) => {
    const texts = store.texts();
    const { deviceId } = keys;
    const seeds = await createSeeds({ texts, deviceId, keys: pairOf(keys) });
    return seeds.current();
  };

  const adminOf = (state, keys) => {
    if (state.admin !== keys.deviceId) throw coded('admin/not-admin');
    return { state, issuer: keys.deviceId, signPrivate: keys.signPrivate };
  };

  const made = (make) =>
    identity.useAccount((store) =>
      identity.use((keys) => make(store, store.state(), keys)),
    );

  const write = async (action, make) => {
    if (busy) throw coded('account/busy');
    busy = true;
    try {
      const event = await made(make);
      const done = await append([event.text]);
      return { action, eventId: event.eventId, head: done.head };
    } finally {
      busy = false;
      await onChanged();
    }
  };

  const remove = async (args) => {
    const { deviceId } = args ?? {};
    if (!isDeviceId(deviceId)) throw coded('admin/device');
    return write('remove', async (store, state, keys) => {
      const signer = adminOf(state, keys);
      if (deviceId === keys.deviceId) throw coded('admin/self');
      const device = deviceOf(state, deviceId);
      if (!isPresent(device)) throw coded('admin/unknown');
      const isFull = device.kind === 'full';
      const seed = isFull ? await currentSeed(store, keys) : null;
      return createRemove({ ...signer, deviceId, seed });
    });
  };

  const addOnce = (device, pop) =>
    write('add', async (store, state, keys) => {
      const signer = adminOf(state, keys);
      const isFull = device.kind === 'full';
      const seed = isFull ? await currentSeed(store, keys) : null;
      return createAdd({ ...signer, device, pop, seed });
    });

  const add = async (args) => {
    const { device, pop } = args ?? {};
    if (!isDeviceId(device?.deviceId)) throw coded('admin/device');
    if (typeof pop !== 'string') throw coded('admin/pop');
    for (let sent = 0; ; sent++) {
      try {
        return await addOnce(device, pop);
      } catch (error) {
        if (error?.code !== LOST || sent >= RESENDS) throw error;
      }
    }
  };

  const handOver = async (args) => {
    const { to, pop } = args ?? {};
    if (!isDeviceId(to)) throw coded('admin/device');
    if (typeof pop !== 'string') throw coded('admin/pop');
    return write('admin', (store, state, keys) => {
      const signer = adminOf(state, keys);
      const device = deviceOf(state, to);
      if (!isPresent(device) || to === keys.deviceId) {
        throw coded('admin/unknown');
      }
      if (device.kind !== 'full') throw coded('admin/kind');
      return createAdmin({ ...signer, to, pop });
    });
  };

  const consent = () =>
    made((store, state, keys) => {
      if (!isPresent(deviceOf(state, keys.deviceId))) {
        throw coded('admin/not-member');
      }
      const { userId } = state;
      const { deviceId, signPrivate } = keys;
      return signPop({ userId, deviceId, action: 'admin', signPrivate });
    });

  const recovery = async (args) => {
    const { payload } = args ?? {};
    return write('recovery', async (store, state, keys) => {
      const signer = adminOf(state, keys);
      const seed = await currentSeed(store, keys);
      return createRecovery({ ...signer, recovery: payload, seed });
    });
  };

  return { add, remove, handOver, consent, recovery };
};

export { createAccountWriter };
