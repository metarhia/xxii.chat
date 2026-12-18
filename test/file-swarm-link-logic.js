'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { setImmediate: turn } = require('node:timers/promises');
const { createHash } = require('node:crypto');

const room = 'a'.repeat(64);
const token = 'b'.repeat(43);
const peerOf = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const chunks = [new Uint8Array(512 * 1024 + 13).fill(7), Uint8Array.of(9)];
const sizes = (index) => chunks[index].length;
const iceServers = [{ urls: 'stun:example.org' }];

const clockOf = () => {
  let time = 0;
  const timers = new Map();
  const tick = async (ms) => {
    const end = time + ms;
    while (timers.size) {
      const next = Math.min(...timers.values());
      if (next > end) break;
      time = next;
      for (const [fn, at] of timers) {
        if (at !== time) continue;
        timers.delete(fn);
        fn();
      }
      await turn();
    }
    time = end;
  };
  return {
    timers,
    tick,
    now: () => time,
    setTimeout: (fn, ms) => {
      const call = () => fn();
      timers.set(call, time + ms);
      return call;
    },
    clearTimeout: (fn) => timers.delete(fn),
  };
};

const channelOf = (label, options) => ({
  label,
  ...options,
  maxRetransmits: null,
  maxPacketLifeTime: null,
  readyState: 'connecting',
  bufferedAmount: 0,
  sent: [],
  send(data) {
    assert.equal(this.readyState, 'open');
    const bytes = data instanceof Uint8Array ? data.slice().buffer : data;
    this.sent.push(bytes);
    if (this.slow) this.bufferedAmount += bytes.byteLength;
    if (this.mute) return;
    queueMicrotask(() => this.other.onmessage?.({ data: bytes }));
  },
  drain() {
    this.bufferedAmount = 0;
    this.onbufferedamountlow?.();
  },
  close() {
    this.readyState = 'closed';
    queueMicrotask(() => this.other?.onclose?.());
  },
});

const connect = (pc, other) => {
  const local = pc.channel;
  const remote = channelOf(local.label, { ordered: local.ordered });
  local.other = remote;
  remote.other = local;
  other.channel = remote;
  other.ondatachannel({ channel: remote });
  for (const channel of [local, remote]) {
    channel.readyState = 'open';
    channel.onopen();
  }
};

const networkOf = () => {
  const all = [];
  function Connection(configuration) {
    const media = 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel';
    const sdp = `v=0\r\ns=peer${all.length}\r\n${media}\r\n`;
    const pc = {
      sdp,
      configuration,
      candidates: [],
      createDataChannel(label, options) {
        this.channel = channelOf(label, options);
        return this.channel;
      },
      createOffer: async () => ({ type: 'offer', sdp }),
      createAnswer: async () => ({ type: 'answer', sdp }),
      async setLocalDescription(description) {
        this.localDescription = description;
        const candidate = { candidate: 'ice', sdpMid: '0', sdpMLineIndex: 0 };
        this.onicecandidate({ candidate });
      },
      async setRemoteDescription(description) {
        this.remoteDescription = description;
        if (description.type !== 'answer') return;
        const other = all.find((one) => one.sdp === description.sdp);
        connect(this, other);
      },
      async addIceCandidate(candidate) {
        assert.ok(this.remoteDescription);
        this.candidates.push(candidate);
      },
      close() {
        this.closed = true;
      },
    };
    all.push(pc);
    return pc;
  }
  return { all, Connection };
};

const fixture = async (t) => {
  const { createSwarmLink } =
    await import('../application/static/file-swarm-link.js');
  const clock = clockOf();
  const rtc = networkOf();
  const members = new Map();
  const signals = [];
  const publish = () => {
    const peers = [...members.keys()];
    for (const api of members.values()) api.emit('peers', { room, peers });
    return peers;
  };
  const join = (n, options = {}) => {
    const peer = n ? peerOf(n) : undefined;
    const hooks = {};
    const client = new EventEmitter();
    const api = new EventEmitter();
    const calls = [];
    const leaves = [];
    const peers = new Map();
    const dropped = [];
    const messages = [];
    const served = [];
    api.announce = async (args) => {
      calls.push(args);
      if (api.offline) throw new Error('offline');
      if (api.refused) return null;
      if (members.has(peer)) return { peers: [...members.keys()] };
      members.set(args.peer, api);
      const peers = publish();
      if (options.hold) await options.hold;
      return { peers, iceServers };
    };
    api.leave = async (args) => {
      leaves.push(args);
      members.delete(args.peer);
      publish();
      return true;
    };
    api.signal = async (args) => {
      signals.push(args);
      const { message, to } = args;
      assert.equal(args.room, room);
      assert.equal(message.protocol, 'metacom:rtc');
      assert.equal(message.version, 1);
      assert.equal(message.source, peer);
      assert.equal(message.target, to);
      assert.equal(args.from, peer);
      const target = members.get(to);
      if (!target) return false;
      if (!api.mute) target.emit('signal', { room, message });
      return true;
    };
    const swarm = {
      state: () => ({ full: false, indices: [0] }),
      add: (id, source) => peers.set(id, source),
      receive: (id, message) => messages.push({ id, message }),
      drop(id) {
        dropped.push(id);
        peers.delete(id);
        hooks.drop(id);
      },
      serve(index) {
        served.push(index);
        return index === 0 ? chunks[0] : null;
      },
    };
    const link = createSwarmLink({
      api,
      client,
      room,
      peer,
      right: { token },
      swarm,
      sizes,
      count: chunks.length,
      timers: clock,
      now: clock.now,
      RTCPeerConnection: rtc.Connection,
      ...options,
    });
    hooks.drop = link.drop;
    t.after(link.close);
    return {
      peer,
      api,
      client,
      link,
      calls,
      leaves,
      peers,
      messages,
      dropped,
      served,
      swarm,
    };
  };
  const pair = async () => {
    const a = join(1);
    const b = join(2);
    await turn();
    const [offer, answer] = rtc.all;
    assert.equal(a.peers.size, 1);
    assert.equal(b.peers.size, 1);
    return { a, b, offer, answer, source: b.peers.get(a.peer) };
  };
  return { join, pair, rtc, clock, signals };
};

test('two joins make one offer and exchange state and chunks', async (t) => {
  const { join, rtc, signals } = await fixture(t);
  const right = { chat: 'chat:open:example', operation: 'message' };
  const a = join(1, { right, host: 'example.org' });
  const b = join(2, { right: { token, key: 'secret' } });
  await turn();
  assert.deepEqual(a.calls[0], {
    room,
    peer: a.peer,
    host: 'example.org',
    source: false,
    ...right,
  });
  assert.equal(b.calls[0].token, token);
  assert.ok(!JSON.stringify(b.calls).includes('secret'));
  assert.equal(rtc.all.length, 2);
  const offers = signals.filter(
    ({ message }) => message.description?.type === 'offer',
  );
  assert.equal(offers.length, 1);
  assert.equal(offers[0].from, b.peer);
  for (const pc of rtc.all) {
    assert.deepEqual(pc.configuration.iceServers, iceServers);
    assert.equal(pc.candidates.length, 1);
    assert.equal(pc.channel.ordered, true);
    assert.equal(pc.channel.binaryType, 'arraybuffer');
  }
  assert.deepEqual(b.messages, [
    { id: a.peer, message: { full: false, indices: [0] } },
  ]);
  a.link.announce({ taking: 1 });
  a.link.announce({ have: 1 });
  const source = b.peers.get(a.peer);
  assert.deepEqual(await source.get(0), chunks[0]);
  assert.equal(await source.get(1), null);
  assert.deepEqual(a.served, [0, 1]);
  assert.deepEqual(
    b.messages.slice(1).map((item) => item.message),
    [{ taking: 1 }, { have: 1 }],
  );
  const frames = rtc.all[1].channel.sent;
  assert.ok(frames.length > 32);
  assert.ok(frames.every((frame) => frame.byteLength <= 16384));
});

test('the swarm rejects a false chunk and takes the node', async (t) => {
  const { createFileSwarm } =
    await import('../application/static/file-swarm.js');
  const { join, clock } = await fixture(t);
  const ids = chunks.map((bytes) =>
    createHash('sha256').update(bytes).digest('hex'),
  );
  const reads = [];
  const hooks = {};
  const swarm = createFileSwarm({
    ids,
    node: async (index) => {
      reads.push(index);
      return chunks[index];
    },
    announce: (message) => hooks.announce(message),
    onDrop: (id) => hooks.drop(id),
  });
  const seed = join(1);
  const viewer = join(2, { swarm });
  Object.assign(hooks, viewer.link);
  await turn();
  assert.deepEqual(await swarm.get(0, { budget: 5000 }), chunks[0]);
  assert.deepEqual(reads, []);
  seed.swarm.serve = () => Uint8Array.of(8);
  seed.link.announce({ have: 1 });
  await turn();
  assert.deepEqual(await swarm.get(1, { budget: 5000 }), chunks[1]);
  assert.deepEqual(reads, [1]);
  assert.equal(swarm.stats.peers, sizes(0));
  await clock.tick(45000);
  assert.equal(seed.peers.size, 0);
  assert.equal(swarm.receive(seed.peer, { have: 1 }), false);
  swarm.close();
});

test('a full buffer pauses, drains and resumes one upload', async (t) => {
  const { pair } = await fixture(t);
  const { a, source, answer } = await pair();
  const { channel } = answer;
  channel.slow = true;
  const first = source.get(0);
  const second = source.get(1);
  await turn();
  assert.deepEqual(a.served, [0]);
  const at = channel.sent.length;
  assert.ok(at > 1 && at < 32);
  assert.ok(channel.bufferedAmountLowThreshold > 0);
  assert.ok(channel.bufferedAmount > channel.bufferedAmountLowThreshold);
  await turn();
  assert.equal(channel.sent.length, at);
  channel.slow = false;
  channel.drain();
  assert.deepEqual(await first, chunks[0]);
  assert.equal(await second, null);
  assert.deepEqual(a.served, [0, 1]);
});

test('abort stops a partial chunk before the next request', async (t) => {
  const { pair } = await fixture(t);
  const { a, b, source, answer, offer } = await pair();
  const { channel } = answer;
  channel.slow = true;
  const stop = new AbortController();
  const first = source.get(0, stop.signal);
  await turn();
  const count = channel.sent.length;
  const before = offer.channel.sent.length;
  stop.abort();
  const next = source.get(0);
  await assert.rejects(first, { name: 'AbortError' });
  await assert.rejects(source.get(0, stop.signal), { name: 'AbortError' });
  await turn();
  assert.equal(offer.channel.sent.length, before + 2);
  assert.equal(channel.sent.length, count + 1);
  channel.slow = false;
  channel.drain();
  assert.deepEqual(await next, chunks[0]);
  assert.deepEqual(a.served, [0, 0]);
  assert.deepEqual(b.dropped, []);
});

test('three uploads at once and a queued peer can cancel', async (t) => {
  const { join, rtc } = await fixture(t);
  const seed = join(1);
  const viewers = [2, 3, 4, 5, 6].map((n) => join(n));
  await turn();
  for (const pc of rtc.all) pc.channel.slow = true;
  const stop = new AbortController();
  const pulls = viewers.map((viewer, index) =>
    viewer.peers.get(seed.peer).get(0, index === 3 ? stop.signal : undefined),
  );
  await turn();
  assert.equal(seed.served.length, 3);
  stop.abort();
  await assert.rejects(pulls[3], { name: 'AbortError' });
  await turn();
  for (const pc of rtc.all) pc.channel.slow = false;
  for (const pc of rtc.all) pc.channel.drain();
  for (const i of [0, 1, 2, 4]) assert.deepEqual(await pulls[i], chunks[0]);
  assert.equal(seed.served.length, 4);
});

const deliver = (pc, data) => pc.channel.onmessage({ data });
const frame = (...bytes) => Uint8Array.from(bytes).buffer;

for (const [why, data] of [
  ['a string', '{"get":0}'],
  ['a short header', frame(4, 0)],
  ['an unknown kind', frame(99, 0, 0)],
  ['an index outside the file', frame(4, 0, 2)],
  ['a control with extra bytes', frame(2, 0, 1, 0)],
  ['an oversized frame', new ArrayBuffer(16385)],
  ['unsolicited data', frame(7, 0, 0, 4)],
  ['an unsolicited miss', frame(6, 0, 1)],
  ['an unsolicited stop', frame(5, 0, 0)],
]) {
  test(`the link drops a peer sending ${why}`, async (t) => {
    const { pair, clock, rtc } = await fixture(t);
    const { b, offer } = await pair();
    deliver(offer, data);
    assert.equal(offer.closed, true);
    assert.equal(b.peers.size, 0);
    assert.deepEqual(b.served, []);
    await clock.tick(45000);
    assert.equal(rtc.all.length, 2);
  });
}

test('a reply must match the request and the stored size', async (t) => {
  for (const data of [
    frame(7, 0, 0, 9),
    frame(7, 0, 1, 9, 9),
    frame(7, 0, 1),
  ]) {
    const { pair } = await fixture(t);
    const { source, offer } = await pair();
    offer.channel.mute = true;
    const answer = source.get(1);
    deliver(offer, data);
    assert.equal(await answer, null);
    assert.equal(offer.closed, true);
  }
});

test('the control rate is bounded each second', async (t) => {
  const { clock, pair } = await fixture(t);
  const { offer, b } = await pair();
  for (let i = 0; i < 128; i++) deliver(offer, frame(2, 0, 0));
  await clock.tick(1000);
  for (let i = 0; i < 128; i++) deliver(offer, frame(3, 0, 1));
  assert.equal(b.messages.length, 257);
  deliver(offer, frame(3, 0, 1));
  assert.equal(offer.closed, true);
});

test('a peer cannot pile requests behind a stalled upload', async (t) => {
  const { pair } = await fixture(t);
  const { source, a, answer } = await pair();
  answer.channel.slow = true;
  const pending = source.get(0);
  await turn();
  deliver(answer, frame(4, 0, 1));
  assert.equal(answer.closed, true);
  assert.equal(await pending, null);
  assert.deepEqual(a.served, [0]);
});

test('a silent peer cannot hold the local queue', async (t) => {
  const { clock, pair } = await fixture(t);
  const { b, source, offer } = await pair();
  offer.channel.mute = true;
  const requests = Array.from({ length: 4 }, () => source.get(0));
  assert.equal(await source.get(0), null);
  await clock.tick(10100);
  assert.deepEqual(await Promise.all(requests), [null, null, null, null]);
  assert.equal(b.peers.size, 0);
  assert.equal(offer.closed, true);
});

test('old signals cannot replace a new attempt', async (t) => {
  const { clock, pair, signals, rtc } = await fixture(t);
  const { a, b, offer } = await pair();
  const old = signals.slice();
  offer.connectionState = 'failed';
  offer.onconnectionstatechange();
  await turn();
  assert.equal(a.peers.size, 0);
  await clock.tick(499);
  assert.equal(rtc.all.length, 2);
  await clock.tick(1);
  assert.equal(rtc.all.length, 4);
  assert.notEqual(old[0].message.generation, signals.at(-1).message.generation);
  for (const { to, message } of old) {
    (to === a.peer ? a : b).api.emit('signal', { room, message });
  }
  await turn();
  assert.equal(rtc.all.length, 4);
  assert.equal(rtc.all[2].candidates.length, 1);
  assert.equal(rtc.all[3].candidates.length, 1);
  assert.deepEqual(await a.peers.get(b.peer).get(0), chunks[0]);
});

test('offers time out and retries grow and end across renewals', async (t) => {
  const { clock, join, rtc } = await fixture(t);
  join(1);
  const b = join(2);
  b.api.mute = true;
  await turn();
  for (const [i, delay] of [500, 1000, 2000, 4000].entries()) {
    await clock.tick(18000 + delay - 1);
    assert.equal(rtc.all.length, i + 1);
    assert.equal(rtc.all[i].closed, true);
    await clock.tick(1);
    assert.equal(rtc.all.length, i + 2);
  }
  await clock.tick(120000);
  assert.equal(rtc.all.length, 5);
  assert.ok(rtc.all.every((pc) => pc.closed));
});

test('only peers of our group and room can signal this viewer', async (t) => {
  const { pair, rtc, signals } = await fixture(t);
  const { a, b, answer } = await pair();
  const offer = signals[0].message;
  const source = peerOf(3);
  a.api.emit('signal', { room, message: { ...offer, source } });
  a.api.emit('peers', { room: 'other', peers: [] });
  a.api.emit('peers', { room, peers: [b.peer, source] });
  await turn();
  assert.equal(rtc.all.length, 2);
  assert.equal(a.peers.size, 1);
  const description = { type: 'offer', sdp: 'm=audio 9 RTP/AVP 0' };
  a.api.emit('signal', { room, message: { ...offer, description } });
  assert.equal(answer.closed, true);
});

test('relay only skips even joining and listening', async (t) => {
  const { join, clock, rtc } = await fixture(t);
  const a = join(1, { relayOnly: true });
  a.client.emit('open');
  await clock.tick(90000);
  a.link.close();
  assert.deepEqual(a.api.eventNames(), []);
  assert.deepEqual(a.calls, []);
  assert.deepEqual(a.leaves, []);
  assert.equal(rtc.all.length, 0);
  assert.equal(clock.timers.size, 0);
});

test('a refusal ends links and the viewer asks again later', async (t) => {
  const { clock, pair } = await fixture(t);
  const { b, offer, source } = await pair();
  b.api.refused = true;
  await clock.tick(13000);
  assert.equal(b.peers.size, 0);
  assert.equal(offer.closed, true);
  assert.equal(await source.get(0), null);
  assert.equal(b.calls.length, 2);
  await clock.tick(58000);
  assert.equal(b.calls.length, 2);
  b.api.refused = false;
  await clock.tick(2000);
  assert.equal(b.calls.length, 3);
  assert.notEqual(b.api.eventNames().length, 0);
});

test('an empty group asks again and keeps a right that holds', async (t) => {
  const { pair } = await fixture(t);
  const { b } = await pair();
  b.api.emit('peers', { room, peers: [] });
  await turn();
  assert.equal(b.calls.length, 2);
  assert.equal(b.peers.size, 1);
  b.api.refused = true;
  b.api.emit('peers', { room, peers: [] });
  await turn();
  assert.equal(b.calls.length, 3);
  assert.equal(b.peers.size, 0);
});

test('a missed renewal keeps the channel until the node returns', async (t) => {
  const { pair, clock, rtc } = await fixture(t);
  const { a, b, source } = await pair();
  b.api.offline = true;
  await clock.tick(12500);
  assert.equal(b.calls.length, 2);
  b.client.emit('close');
  await clock.tick(46000);
  assert.equal(b.calls.length, 2);
  assert.deepEqual(await source.get(0), chunks[0]);
  b.api.offline = false;
  b.client.emit('open');
  await turn();
  assert.equal(b.calls.length, 3);
  assert.equal(rtc.all.length, 2);
  assert.equal(b.peers.get(a.peer), source);
  b.api.emit('peers', { room, peers: [b.peer] });
  assert.equal(b.peers.size, 0);
});

test('close settles transfers and ignores a late reply', async (t) => {
  const { pair, clock, rtc, signals } = await fixture(t);
  const { a, b, source, answer } = await pair();
  const renewal = Promise.withResolvers();
  b.api.announce = (args, { signal }) => {
    renewal.signal = signal;
    return renewal.promise;
  };
  await clock.tick(12000);
  answer.channel.slow = true;
  const stop = new AbortController();
  const first = source.get(0, stop.signal);
  const queued = source.get(1);
  await turn();
  b.link.close();
  b.link.close();
  a.link.close();
  assert.ok(renewal.signal.aborted);
  const sent = signals.length;
  stop.abort();
  renewal.resolve({ peers: [a.peer, b.peer] });
  await turn();
  await clock.tick(90000);
  assert.equal(await first, null);
  assert.equal(await queued, null);
  assert.equal(clock.timers.size, 0);
  assert.equal(signals.length, sent);
  assert.equal(rtc.all.length, 2);
  for (const pc of rtc.all) {
    assert.equal(pc.closed, true);
    assert.equal(pc.onicecandidate, null);
    assert.equal(pc.channel.onmessage, null);
    assert.equal(pc.channel.onbufferedamountlow, null);
  }
  for (const viewer of [a, b]) {
    assert.deepEqual(viewer.leaves, [{ room, peer: viewer.peer }]);
    assert.deepEqual(viewer.api.eventNames(), []);
    assert.deepEqual(viewer.client.eventNames(), []);
  }
});

test('a random place is renewed and left under the same id', async (t) => {
  const { join, clock } = await fixture(t);
  const { calls, leaves, link, swarm } = join();
  await turn();
  const { peer } = calls[0];
  assert.match(peer, /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/);
  swarm.state = () => ({ full: true, indices: [0, 1] });
  await clock.tick(12000);
  assert.equal(calls[1].peer, peer);
  assert.equal(calls[1].source, true);
  link.close();
  assert.deepEqual(leaves, [{ room, peer }]);
});

test('an early offer waits for admission and ICE settings', async (t) => {
  const { join, signals, rtc } = await fixture(t);
  const hold = Promise.withResolvers();
  const a = join(1, { hold: hold.promise });
  const b = join(2);
  await turn();
  assert.equal(signals.length, 2);
  assert.equal(rtc.all.length, 1);
  assert.equal(a.peers.size, 0);
  hold.resolve();
  await turn();
  assert.equal(rtc.all.length, 2);
  assert.deepEqual(rtc.all[1].configuration.iceServers, iceServers);
  assert.deepEqual(await a.peers.get(b.peer).get(0), chunks[0]);
});

test('an empty group during an announce asks again after it', async (t) => {
  const { join, clock } = await fixture(t);
  const hold = Promise.withResolvers();
  join(1);
  const b = join(2, { hold: hold.promise });
  b.api.emit('peers', { room, peers: [] });
  b.api.refused = true;
  hold.resolve();
  await turn();
  await clock.tick(1);
  await turn();
  assert.equal(b.calls.length, 2);
  assert.equal(b.peers.size, 0);
});

test('an oversized frame ends even a requested transfer', async (t) => {
  const { pair } = await fixture(t);
  const { source, offer } = await pair();
  offer.channel.mute = true;
  const answer = source.get(0);
  const data = new Uint8Array(16385);
  data[0] = 7;
  deliver(offer, data.buffer);
  assert.equal(offer.closed, true);
  assert.equal(await answer, null);
});

test('the initial state fits even the largest manifest', async (t) => {
  const { join, rtc } = await fixture(t);
  const count = 16384;
  const a = join(1, { count });
  const indices = Array.from({ length: count }, (_, i) => i);
  a.swarm.state = () => ({ full: true, indices });
  const b = join(2, { count });
  await turn();
  assert.deepEqual(b.messages[0].message, { full: true, indices });
  assert.equal(rtc.all[1].channel.sent[0].byteLength, 2049);
});

test('an extra channel closes the connection', async (t) => {
  const { pair } = await fixture(t);
  const { answer, a } = await pair();
  const channel = channelOf(answer.channel.label, { ordered: true });
  answer.ondatachannel({ channel });
  assert.equal(channel.readyState, 'closed');
  assert.equal(answer.closed, true);
  assert.equal(a.peers.size, 0);
});

test('close during negotiation stops signaling and all retries', async (t) => {
  const { join, rtc, clock, signals } = await fixture(t);
  const held = Promise.withResolvers();
  const a = join(1);
  const b = join(2);
  b.api.signal = (args, { signal }) => {
    held.signal = signal;
    return held.promise;
  };
  await turn();
  b.link.close();
  a.link.close();
  assert.ok(held.signal.aborted);
  held.resolve(true);
  await turn();
  await clock.tick(90000);
  assert.equal(rtc.all.length, 1);
  assert.equal(signals.length, 0);
  assert.equal(clock.timers.size, 0);
});
