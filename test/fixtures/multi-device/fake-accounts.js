'use strict';

const fakes = new Map();
const patched = new WeakSet();

// Accounts a test attaches without a list on the node: until `restore`
// the admission sees them as accepted and their records name the devices
// they attached. Test files run side by side, so the records are patched
// once and every file removes only its own accounts
const recordOf = (userId, devices) => ({
  userId,
  seq: 1,
  head: userId,
  number: 0,
  admin: devices.keys().next().value ?? '',
  devices: [...devices.values()],
});

const createFakes = (domain) => {
  const accounts = domain.accounts;
  if (!patched.has(accounts)) {
    patched.add(accounts);
    const original = accounts.recordOf;
    accounts.recordOf = (userId) => {
      const devices = fakes.get(userId);
      if (devices === undefined) return original.call(accounts, userId);
      return Promise.resolve(recordOf(userId, devices));
    };
  }
  const own = new Set();
  const admit = (userId, deviceId, kind = 'full') => {
    if (!fakes.has(userId)) {
      own.add(userId);
      fakes.set(userId, new Map());
      const record = { state: 'accepted', at: Date.now() };
      domain.admission.records.set(userId, record);
    }
    const device = { deviceId, kind, added: 1, removed: 0 };
    fakes.get(userId).set(deviceId, device);
  };
  const restore = () => {
    for (const userId of own) {
      fakes.delete(userId);
      domain.admission.records.delete(userId);
    }
  };
  return { admit, restore };
};

module.exports = { createFakes };
