'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/personal-build.js');

const INTERACTIVE = [
  'read-direct',
  'read-personal',
  'receive-call',
  'relay',
  'send-message',
  'store-ciphertext',
  'write-personal',
];

const ids = {
  fileId: 'AAAAAAAAAAAAAAAAAAAAAA',
  manifest: 'ab'.repeat(32),
};

const setup = async () => {
  const lib = await build.load();
  lib.perms = await import('../application/static/permissions.js');
  lib.fileOp = await import('../application/static/file-operation.js');
  const alice = await build.createUser(lib, 'fops');
  await alice.admit('b', INTERACTIVE);
  await alice.admit('s', ['store-ciphertext'], 'none', 'server');
  await alice.admit('r', ['read-personal']);
  const a = await build.createDevice(lib, alice, 'a');
  const b = await build.createDevice(lib, alice, 'b');
  return { lib, alice, a, b };
};

const shareKeys = async (from, to) => {
  const { queue } = from.running.active();
  const mine = queue.list().filter((e) => e.recipient === to.entry.deviceId);
  const items = mine.map((item) => ({ seq: item.id, text: item.text }));
  await to.running.active().keys.accept(items);
  await queue.done(mine.map((item) => item.id));
};

const boot = async (device) => {
  device.running = device.service();
  await device.running.start();
};

const texts = (device) =>
  device.running
    .active()
    .store.outbox.due(100)
    .map((entry, position) => ({ text: entry.text, position }));

test('the files scope follows the permissions of its owner', async () => {
  const { lib, alice } = await setup();
  const { state } = await alice.store.status();
  const { canFiles, can } = lib.perms;
  const { parseScope, filesScope, directScope } = lib.scopes;
  const own = parseScope(filesScope(alice.userId));
  const [x, y] = [alice.userId, 'f'.repeat(64)].sort();
  const pair = parseScope(directScope(`${x}_${y}`));
  const other = parseScope(filesScope('e'.repeat(64)));
  const id = (label) => alice.devices[label].deviceId;
  assert.equal(canFiles(state, id('a'), own, 'read'), true);
  assert.equal(canFiles(state, id('a'), own, 'write'), true);
  assert.equal(canFiles(state, id('a'), pair, 'write'), true);
  assert.equal(canFiles(state, id('a'), other, 'read'), false);
  assert.equal(canFiles(state, id('r'), own, 'read'), true);
  assert.equal(canFiles(state, id('r'), own, 'write'), false);
  assert.equal(canFiles(state, id('s'), own, 'store'), true);
  assert.equal(canFiles(state, id('s'), own, 'read'), false);
  assert.equal(canFiles(state, id('s'), pair, 'write'), false);
  assert.equal(canFiles(state, 'f'.repeat(64), own, 'read'), false);
  assert.equal(can(state, id('a'), 'read-files', own), true);
  assert.equal(can(state, id('r'), 'write-files', own), false);
  assert.equal(can(state, id('a'), 'read-files', pair), false);
});

test('a file reference is a typed operation with a strict shape', async () => {
  const { lib } = await setup();
  const { fileMutation, refOf, checkFileDelta } = lib.fileOp;
  const ref = { ...ids, rev: 3 };
  const mutation = fileMutation(ref);
  assert.equal(mutation.target, `file:${ids.manifest}`);
  assert.deepEqual(refOf(mutation.fields), ref);
  assert.equal(refOf({ ...ref, rev: -1 }), null);
  assert.equal(refOf({ ...ref, manifest: 'zz' }), null);
  assert.equal(refOf({ ...ref, fileId: 'short' }), null);
  assert.equal(refOf(null), null);
  const lww = (value) => ({ $lww: { value, time: 1, replica: 'r' } });
  const data = {
    fileId: lww(ref.fileId),
    rev: lww(ref.rev),
    manifest: lww(ref.manifest),
  };
  const delta = { id: 'p-x', entity: 'file', target: mutation.target, data };
  assert.equal(checkFileDelta({ delta }), true);
  const other = { ...delta, target: 'file:other' };
  assert.equal(checkFileDelta({ delta: other }), 'target');
  const extra = { ...delta, data: { ...data, name: lww('x') } };
  assert.equal(checkFileDelta({ delta: extra }), 'field');
  const note = { ...delta, entity: 'note' };
  assert.equal(checkFileDelta({ delta: note }), 'entity');
});

test('a file operation travels between devices of one user', async () => {
  const { lib, a, b } = await setup();
  await boot(a);
  await boot(b);
  await shareKeys(a, b);
  const { fileMutation, FILE_TYPE } = lib.fileOp;
  const ref = { ...ids, rev: 0 };
  const storeA = a.running.active().store;
  const done = await storeA.commit(fileMutation(ref), FILE_TYPE);
  assert.equal(done.state, 'committed');
  const results = await b.running.active().store.receive(texts(a));
  assert.ok(results.every((result) => result.status === 'applied'));
  const read = await b.running.api.query({ entity: 'file' });
  assert.equal(read.items.length, 1);
  assert.equal(read.items[0].value.manifest, ids.manifest);
  const bad = { entity: 'note', target: 'file:x', fields: { a: 1 } };
  await assert.rejects(storeA.commit(bad, FILE_TYPE), {
    code: 'personal/invalid',
  });
  const shape = fileMutation({ ...ref, manifest: 'nothex' });
  await assert.rejects(storeA.commit(shape, FILE_TYPE), {
    code: 'personal/invalid',
  });
  const plain = fileMutation(ref);
  await assert.rejects(storeA.commit(plain, 'unknown'), {
    code: 'personal/type',
  });
});

test('a registered entity cannot be written as a file operation', async () => {
  const { lib, a } = await setup();
  await boot(a);
  const storeA = a.running.active().store;
  const note = { entity: 'note', target: 'n1', fields: { text: 'x' } };
  await assert.rejects(storeA.commit(note, lib.fileOp.FILE_TYPE), {
    code: 'personal/invalid',
  });
  const data = { fileId: ids.fileId, rev: 0, manifest: ids.manifest };
  const fake = { entity: 'file', target: `file:${ids.manifest}`, fields: data };
  const done = await a.running.api.mutate(fake).catch((error) => error.code);
  assert.equal(done, 'personal/invalid');
});
