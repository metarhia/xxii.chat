'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const DEVICE = 'd'.repeat(64);
const FIELDS = { scope: 'direct:x', operation: 'op1', blob: 'b'.repeat(64) };
const FRAME = { request: 'r1', device: DEVICE, ...FIELDS, ids: ['i1', 'i2'] };

const setup = async () => {
  const { createPeerFileLink } =
    await import('../application/static/peer-file-link.js');
  const calls = [];
  const worker = {
    active: true,
    call: async (unit, name, args) => {
      calls.push([unit, name, args]);
      return { ids: ['i1'] };
    },
  };
  const peer = { active: true };
  const state = { principal: { deviceId: DEVICE }, worker };
  const link = createPeerFileLink({
    peer,
    principal: () => state.principal,
    browser: () => state.worker,
  });
  return { link, calls, peer, state };
};

test('only the worker sees its request and the verified device', async () => {
  const { link, calls, peer } = await setup();
  peer.call = async (unit, method, args, options) => {
    assert.deepEqual([unit, method], ['peerfiles', 'have']);
    assert.deepEqual(args, { ...FIELDS, ids: FRAME.ids });
    assert.equal(options.peerId, DEVICE);
    assert.equal(options.timeout, 20000);
    return { ids: ['i1'], device: 'x', scope: 'y', operation: 'op2' };
  };
  assert.equal(await link.request({ ...FRAME, device: 'x' }), false);
  assert.deepEqual(await link.request(FRAME), ['i1']);
  assert.deepEqual(calls, []);
  const signal = new AbortController().signal;
  const input = { ...FRAME, device: 'x' };
  assert.deepEqual(await link.have(input, { signal }), { ids: ['i1'] });
  const args = { ...FIELDS, ids: FRAME.ids, device: DEVICE };
  assert.deepEqual(calls[0], ['peerfiles', 'serveHave', args]);
});

test('a new session or worker cannot inherit an inventory', async () => {
  for (const field of ['principal', 'worker']) {
    const { link, peer, state, calls } = await setup();
    peer.call = async () => {
      state[field] = { ...state[field] };
      return { ids: ['i1'] };
    };
    assert.equal(await link.request(FRAME), false);
    assert.deepEqual(calls, []);
    state.worker.call = peer.call;
    const signal = new AbortController().signal;
    assert.deepEqual(await link.have(FRAME, { signal }), { ids: [] });
  }
});

test('a link asks for at most eight inventories at once', async () => {
  const { link, peer } = await setup();
  const wait = Promise.withResolvers();
  peer.call = () => wait.promise;
  const ask = (request) => link.request({ ...FRAME, request });
  const work = Array.from({ length: 8 }, (_, i) => ask(String(i)));
  assert.equal(await ask('busy'), false);
  wait.resolve({ ids: [] });
  assert.ok((await Promise.all(work)).every(Boolean));
  const again = ask('again');
  assert.equal(await ask('again'), false);
  assert.deepEqual(await again, []);
});
