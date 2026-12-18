'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { open, createMemoryFiles } = require('globalstorage');
const { recordSlot } = require('globalstorage/lib/records.js');

const STATIC = '../application/static/';
const userId = 'a'.repeat(64);
const deviceId = 'b'.repeat(64);

const setup = async (t, options = {}) => {
  const schema = await import(`${STATIC}storage-schema.js`);
  const storage = await open({
    memory: true,
    schema: schema.productSchema,
    ...options,
  });
  t.after(() => storage.close());
  return { storage, ...schema };
};

test('private preferences are encrypted per account', async (t) => {
  const files = createMemoryFiles();
  const { storage, productId } = await setup(t, { files });
  const { createLocalPreferences } = await import(
    `${STATIC}local-preferences.js`
  );
  let current = { userId, deviceId };
  let api;
  const proxy = {
    register: (_, value) => {
      api = value;
    },
    broadcast: () => {},
  };
  const report = (error) => {
    throw error;
  };
  const prefs = createLocalPreferences({
    storage,
    proxy,
    account: () => current,
    report,
  });
  const { binding } = await api.state();
  const key = 'xxii:ice';
  await api.writePrivate({ binding, key, value: 'private TURN credential' });
  const page = await api.privatePage({ binding });
  assert.deepEqual(page.items, [[key, 'private TURN credential']]);
  const scope = `local:preferences:${userId}`;
  const id = productId('local-private-preference', scope, key);
  const slot = recordSlot(id);
  const physical = await files.read(
    `records/${slot.slice(0, 2)}`,
    `${slot}.json`,
  );
  assert.doesNotMatch(physical, /private TURN credential/);
  current = { userId: 'c'.repeat(64), deviceId };
  prefs.invalidate();
  await assert.rejects(api.privatePage({ binding }));
  const next = await api.state();
  assert.deepEqual(await api.privatePage({ binding: next.binding }), {
    items: [],
    next: null,
  });
});
