'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { productStorage } = require('./fixtures/storage.js');

const FILE = path.join(__dirname, '../application/domain/hosted-peer.js');
const SCOPE = 'hosted:chat:general';
const hex = (n) => n.toString(16).padStart(64, '0');

const loadPeer = async (storage) => {
  const { storageProducts } =
    await import('../application/static/storage-products.js');
  const client = {};
  const remote = {};
  const own = { userId: hex(1), deviceId: hex(2), sessionId: 's1', head: 'h' };
  const other = {
    userId: hex(3),
    deviceId: hex(4),
    sessionId: 's2',
    head: 'h',
  };
  const selection = (principal) => ({
    sessionId: principal.sessionId,
    selected: new Set([SCOPE]),
    version: 1,
    control: new AbortController(),
  });
  const hosting = {
    version: 1,
    connections: new Map([
      [client, selection(own)],
      [remote, selection(other)],
    ]),
    principal: async (who) => (who === client ? own : other),
    approved: async () => true,
    resource: async () => true,
    parse: (scope) =>
      scope === SCOPE ? { scope, entity: 'chat', id: 'general' } : null,
  };
  const sandbox = {
    node: { crypto },
    db: {
      globalstorage: {
        products: storageProducts(storage),
        chat: { MAX_FILE_SIZE: 1024, PROFILE_PHOTO: 'profile-photo' },
      },
    },
    domain: {
      hosting,
      presence: {
        clients: new Map([
          [own.deviceId, client],
          [other.deviceId, remote],
        ]),
      },
    },
  };
  const peer = vm.runInNewContext(fs.readFileSync(FILE, 'utf8'), sandbox, {
    filename: FILE,
  });
  return { peer, client, device: other.deviceId };
};

test('an ill-formed attachment id is refused, not thrown', async (t) => {
  const storage = await productStorage();
  t.after(() => storage.close());
  const { peer, client, device } = await loadPeer(storage);
  const attachment = {
    parent: 'm1',
    revision: hex(5),
    parentRevision: hex(6),
    checksum: hex(7),
    size: 1,
  };
  for (const id of ['\ud800', `a\udc00b`, 'f'.repeat(129), 'f1']) {
    const input = {
      device,
      scopes: [SCOPE],
      attachment: { ...attachment, id },
    };
    assert.equal(await peer.approve(client, input), null);
  }
  const parent = '\udbff';
  const input = {
    device,
    scopes: [SCOPE],
    attachment: { ...attachment, id: 'f1', parent },
  };
  assert.equal(await peer.approve(client, input), null);
});
