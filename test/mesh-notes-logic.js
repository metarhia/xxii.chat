'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');

const facts = createRequire(__filename)('metacom/lib/protection.js');

const STATIC = '../application/static/';
const load = () => import(`${STATIC}mesh-notes.js`);
const board = () => import(`${STATIC}transport-protection.js`);

const DEVICE = 'a'.repeat(64);
const USER = 'b'.repeat(64);

const printOf = (pair) => `sha-256 ${new Array(32).fill(pair).join(':')}`;

const verified = (route = 'direct') => {
  const fingerprints = { local: printOf('AA'), remote: printOf('BB') };
  const hop = facts.webrtcHop('peer-1', { fingerprints, route });
  const binding = facts.linkBinding([hop], 'initiator');
  const peer = { fingerprint: 'sha-256:ab', algorithm: 'Ed25519' };
  const endpoint = {
    state: 'established',
    role: 'initiator',
    sealing: 'selected',
    binding: 'dtls',
    peer: { ...peer, verified: true, credential: { secret: 'x' } },
    exporter: 'SECRET-EXPORTER',
    id: 'session-id',
  };
  return facts.describeProtection([hop], endpoint, binding);
};

const noteOf = (extra = {}) => ({
  device: DEVICE,
  state: 'linked',
  protection: verified(),
  owner: USER,
  until: 0,
  ...extra,
});

test('a note keeps only what a label needs', async () => {
  const { readNote } = await load();
  const note = readNote(noteOf());
  assert.equal(note.device, DEVICE);
  assert.equal(note.owner, USER);
  const text = JSON.stringify(note);
  for (const secret of ['SECRET-EXPORTER', 'session-id', 'credential']) {
    assert.equal(text.includes(secret), false, secret);
  }
  assert.equal(text.includes('sha-256'), false);
  assert.deepEqual(Object.keys(note.protection.endpoint).sort(), [
    'binding',
    'code',
    'peer',
    'sealing',
    'state',
  ]);
  assert.deepEqual(note.protection.endpoint.peer, { verified: true });
});

test('a label is computed again from the facts of a note', async () => {
  const { readNote } = await load();
  const { describeTransport } = await board();
  const note = readNote(noteOf());
  const options = { kind: 'mesh' };
  const own = describeTransport(verified(), options);
  const copy = describeTransport(note.protection, options);
  assert.equal(copy.label, own.label);
  assert.equal(copy.level, 'protected');
  const relay = readNote(noteOf({ protection: verified('relay') }));
  const through = describeTransport(relay.protection, options);
  assert.match(through.label, /^Through a relay/);
  const forged = { ...noteOf(), label: 'Trusted server', ordinary: 'endpoint' };
  assert.equal(JSON.stringify(readNote(forged)).includes('Trusted'), false);
});

test('a note that is not well formed is refused', async () => {
  const { readNote } = await load();
  const bad = (extra) => readNote(noteOf(extra));
  assert.equal(readNote(null), null);
  assert.equal(readNote('x'), null);
  assert.equal(bad({ device: 'short' }), null);
  assert.equal(bad({ state: 'trusted' }), null);
  assert.equal(bad({ protection: null }), null);
  assert.equal(bad({ protection: { hops: [], endpoint: {} } }), null);
  const long = 'x'.repeat(200);
  const hop = { ...verified().hops[0], name: long };
  assert.equal(bad({ protection: { ...verified(), hops: [hop] } }), null);
  const wild = { ...verified().hops[0], encryption: 'rot13' };
  assert.equal(bad({ protection: { ...verified(), hops: [wild] } }), null);
  const hops = new Array(9).fill(verified().hops[0]);
  assert.equal(bad({ protection: { ...verified(), hops } }), null);
  const state = { ...verified().endpoint, state: 'maybe' };
  const odd = { ...verified(), endpoint: state };
  assert.equal(bad({ protection: odd }), null);
  assert.equal(bad({ owner: 'not-a-user' }).owner, '');
  assert.equal(bad({ until: -5 }).until, 0);
  assert.equal(bad({ until: 1.5 }).until, 0);
});

test('a failed note has a retry time, a connecting one has none', async () => {
  const { readNote } = await load();
  const protection = verified();
  const failed = readNote(noteOf({ state: 'failed', until: 99, protection }));
  assert.equal(failed.until, 99);
  assert.equal(failed.owner, '');
  const connecting = readNote(noteOf({ state: 'connecting', until: 99 }));
  assert.equal(connecting.protection, null);
  assert.equal(connecting.until, 0);
  const linked = readNote(noteOf({ until: 99 }));
  assert.equal(linked.until, 0);
});

test('the notes of a payload are bounded and one for each device', async () => {
  const { readNotes, MAX_NOTES } = await load();
  assert.deepEqual(readNotes(undefined), []);
  assert.deepEqual(readNotes({ length: 3 }), []);
  const device = (index) => index.toString(16).padStart(64, '0');
  const many = [];
  for (let i = 0; i < MAX_NOTES + 20; i++) {
    many.push(noteOf({ device: device(i) }));
  }
  assert.equal(readNotes(many).length, MAX_NOTES);
  const twice = [noteOf(), noteOf({ state: 'connecting' }), { bad: true }];
  const found = readNotes(twice);
  assert.equal(found.length, 1);
  assert.equal(found[0].state, 'linked');
});
