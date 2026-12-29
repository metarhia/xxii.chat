'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../application/static/delivery.js');
const plain = (text) => `${text}`.replace(/[\u2068\u2069]/g, '');

test('a message with files tells how far sending is', async () => {
  const { deliveryOf } = await load();
  const pending = { status: 'pending', code: '' };
  assert.equal(plain(deliveryOf(pending)), 'sending');
  const sealing = { state: 'sealing', size: 2000, done: 500 };
  assert.equal(plain(deliveryOf(pending, sealing)), 'preparing 25%');
  const uploading = { state: 'uploading', size: 3, done: 3 };
  assert.equal(plain(deliveryOf(pending, uploading)), 'sending 99%');
  const confirmed = { status: 'confirmed', code: '' };
  assert.equal(deliveryOf(confirmed, sealing), '');
  const failed = { status: 'failed', code: 'ECLOCK' };
  assert.match(deliveryOf(failed, sealing), /clock of this device/);
  const unfounded = { status: 'failed', code: 'chat/unfounded' };
  assert.match(deliveryOf(unfounded), /chat could not be created/);
});

test('direct delivery remains visible after confirmation', async () => {
  const { deliveryOf } = await load();
  const pending = { status: 'pending', delivered: true, waits: 'sync/offline' };
  assert.equal(plain(deliveryOf(pending)), 'delivered directly');
  const stored = { status: 'confirmed', delivered: true };
  assert.equal(plain(deliveryOf(stored)), 'delivered directly');
  assert.equal(plain(deliveryOf({ ...stored, status: 'failed' })), 'not sent');
});

test('a full server is named in place of plain sending', async () => {
  const { deliveryOf } = await load();
  const waiting = { status: 'pending', code: '', waits: 'chats/disk' };
  const progress = { state: 'uploading', size: 10, done: 5 };
  assert.equal(
    plain(deliveryOf(waiting, progress)),
    'the server has no room, waiting',
  );
  const offline = { status: 'pending', code: '', waits: 'sync/offline' };
  assert.equal(plain(deliveryOf(offline)), 'waiting for a connection');
  const keyless = { status: 'pending', code: '', waits: 'keys/none' };
  assert.equal(plain(deliveryOf(keyless)), 'waiting for its key');
  const blocked = { status: 'pending', code: '', waits: 'chat/blocked' };
  assert.equal(
    plain(deliveryOf(blocked)),
    'waiting while the contact is blocked',
  );
  assert.equal(
    plain(deliveryOf({ status: 'pending', code: 'chats/rate' })),
    'sending',
  );
});

test('a download shows its share and ends without a note', async () => {
  const { Transfers } = await load();
  const transfers = new Transfers();
  const blob = 'b'.repeat(64);
  assert.equal(
    plain(transfers.fetched({ blob, state: 'waiting' })),
    'waiting to download',
  );
  const running = { blob, state: 'running', count: 8, stored: 2 };
  assert.equal(plain(transfers.fetched(running)), 'downloading 25%');
  assert.equal(plain(transfers.fetching(blob)), 'downloading 25%');
  const complete = { blob, state: 'complete', count: 8, stored: 8 };
  assert.equal(transfers.fetched(complete), '');
  assert.equal(transfers.fetching(blob), '');
});

test('sending can be cancelled until the files are on the node', async () => {
  const { Transfers } = await load();
  const transfers = new Transfers();
  const sending = [{ opId: 'op1', state: 'sealing', size: 10, done: 4 }];
  const active = [{ blob: 'c1', state: 'running', count: 4, stored: 1 }];
  transfers.restore({ sending, active });
  assert.deepEqual(transfers.sending('op1'), {
    state: 'sealing',
    size: 10,
    done: 4,
  });
  assert.equal(plain(transfers.fetching('c1')), 'downloading 25%');
  transfers.sent({ opId: 'op1', state: 'uploading', size: 10, done: 6 });
  assert.equal(transfers.sending('op1').state, 'uploading');
  transfers.sent({ opId: 'op1', state: 'uploading', size: 10, done: 10 });
  assert.equal(transfers.sending('op1'), null);
  transfers.sent({ opId: 'op2', state: 'sealing', size: 10, done: 1 });
  transfers.forget('op2');
  assert.equal(transfers.sending('op2'), null);
  transfers.sent({ opId: 'op3', state: 'sealing', size: 10, done: 1 });
  transfers.sent({ opId: 'op3', state: 'stopped', size: 10, done: 1 });
  assert.equal(transfers.sending('op3'), null);
});

test('one server can wait without a failure or a false receipt', async () => {
  const { deliveryOf } = await load();
  const record = { status: 'confirmed', waits: 'chat/copy' };
  const label = 'On your server. Waiting for the other server.';
  assert.equal(plain(deliveryOf(record)), label);
  assert.equal(
    plain(deliveryOf({ ...record, delivered: true })),
    `delivered directly · ${label}`,
  );
  assert.equal(
    plain(deliveryOf({ status: 'pending', waits: 'chat/home' })),
    'On the other server. Waiting for yours.',
  );
});

test('a failed second copy leaves the first one sent', async () => {
  const { deliveryOf } = await load();
  const record = { status: 'confirmed', code: 'chat/copy' };
  assert.equal(plain(deliveryOf(record)), 'sent · copy failed');
  const delivered = { ...record, delivered: true };
  assert.equal(
    plain(deliveryOf(delivered)),
    'delivered directly · copy failed',
  );
});

test('a failed copy never says sent before the home reply', async () => {
  const { deliveryOf } = await load();
  const record = { status: 'pending', code: 'chat/copy' };
  assert.equal(plain(deliveryOf(record)), 'sending · copy failed');
});
