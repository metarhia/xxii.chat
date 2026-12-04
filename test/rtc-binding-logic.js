'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../application/static/rtc-binding.js');

const sdp = (fingerprint) =>
  `v=0\r\ns=-\r\na=fingerprint:${fingerprint}\r\na=setup:actpass\r\n`;

const FA = 'sha-256 AA:BB:CC';
const FB = 'sha-256 11:22:33';
const rtc = (source, target, extra) => ({
  protocol: 'metacom:rtc',
  source,
  target,
  generation: 'g1',
  ...extra,
});

test('the fingerprint is read from the SDP and normalized', async () => {
  const { fingerprintOf } = await load();
  assert.equal(fingerprintOf(sdp('SHA-256 aa:bb:cc')), FA);
  assert.equal(fingerprintOf('v=0\r\n'), '');
  assert.equal(fingerprintOf(null), '');
  assert.equal(fingerprintOf(sdp('sha-256 zz')), '');
  const two = sdp(FA) + 'a=fingerprint:sha-256 DD:EE\r\n';
  assert.equal(fingerprintOf(two), '');
  const same = sdp(FA) + 'a=fingerprint:sha-256 AA:BB:CC\r\n';
  assert.equal(fingerprintOf(same), FA);
});

test('an offerer takes the first answer of its own generation', async () => {
  const { createFingerprints } = await load();
  const track = createFingerprints({
    localId: 'a',
    remoteId: 'b',
    role: 'offerer',
  });
  assert.equal(track.read(), null);
  track.sent(rtc('a', 'b', { description: { type: 'offer', sdp: sdp(FA) } }));
  const forged = { type: 'answer', sdp: sdp('sha-256 EE:EE') };
  track.received(rtc('b', 'a', { generation: 'other', description: forged }));
  track.received(rtc('x', 'a', { description: forged }));
  assert.equal(track.read(), null);
  const answer = { type: 'answer', sdp: sdp(FB) };
  track.received(rtc('b', 'a', { description: answer }));
  track.received(rtc('b', 'a', { description: forged }));
  assert.deepEqual(track.read(), { local: FA, remote: FB });
  track.reset();
  assert.equal(track.read(), null);
});

test('an answerer takes the first offer addressed to it', async () => {
  const { createFingerprints } = await load();
  const track = createFingerprints({
    localId: 'b',
    remoteId: 'a',
    role: 'answerer',
  });
  const wrongType = { type: 'answer', sdp: sdp('sha-256 EE:EE') };
  track.received(rtc('a', 'b', { description: wrongType }));
  track.received(rtc('a', 'c', { description: wrongType }));
  track.received({ ...rtc('a', 'b'), protocol: 'x' });
  const offer = { type: 'offer', sdp: sdp(FA) };
  track.received(rtc('a', 'b', { description: offer }));
  track.sent(rtc('b', 'a', { description: { type: 'answer', sdp: sdp(FB) } }));
  track.received(rtc('a', 'b', { description: offer }));
  assert.deepEqual(track.read(), { local: FB, remote: FA });
});
