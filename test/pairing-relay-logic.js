'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('pairing relay opens an inactive server before create', async () => {
  const { createServerRelay } =
    await import('../application/static/pairing-relay.js');
  let active = false;
  let opened = 0;
  const server = {
    get active() {
      return active;
    },
    async load() {},
    api: {
      pairing: {
        on() {},
        async create(args) {
          return { id: args.id, method: args.method, code: '1', ttl: 1 };
        },
      },
    },
  };
  const pairing = createServerRelay(
    () => server,
    async () => {
      opened += 1;
      active = true;
    },
  );
  const created = await pairing.create({ id: 'a', method: 'link' });
  assert.equal(opened, 1);
  assert.equal(created.method, 'link');
  await pairing.create({ id: 'b', method: 'link' });
  assert.equal(opened, 1);
});
