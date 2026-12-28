'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { flush, installLive, stubProperty } = require('./fakes.js');

const load = () => import('../application/static/streaming.js');

const DESTINATIONS = ['one', 'two'].map((id) => ({
  id,
  name: id,
  url: `https://${id}.example/whip`,
  token: '',
  bitrate: 6000000,
  enabled: true,
}));

const createStreaming = async (t) => {
  const live = installLive(t);
  const connections = [];
  class Connection extends EventTarget {
    constructor() {
      super();
      this.senders = [];
      this.iceGatheringState = 'new';
      this.createOffer = async () => ({ type: 'offer', sdp: 'v=0' });
      this.setLocalDescription = async () => undefined;
      connections.push(this);
    }

    addTransceiver(track) {
      const sender = { track };
      sender.replaceTrack = async (next) => void (sender.track = next);
      this.senders.push(sender);
      return { sender };
    }

    getSenders() {
      return this.senders;
    }

    close() {
      this.isClosed = true;
    }
  }
  stubProperty(t, globalThis, 'window', new EventTarget());
  stubProperty(t, globalThis, 'RTCPeerConnection', Connection);
  const sound = { kind: 'audio', name: 'mixer' };
  const program = {
    mixer: { track: sound },
    compositor: { track: { kind: 'video' } },
  };
  const holds = new Set();
  const stage = {
    session: { phase: 'joined', call: 'call', endpoint: 'ada:1' },
    recording: {
      hold: (owner) => {
        holds.add(owner);
        return program;
      },
      unhold: (owner) => void holds.delete(owner),
      paint: () => undefined,
    },
    hooks: {
      update: async () => undefined,
      ice: async () => ({ iceServers: [] }),
      stream: async () => ({ status: 200 }),
      fail: assert.fail,
      notice: () => undefined,
    },
  };
  const { Streaming } = await load();
  const streaming = new Streaming(stage);
  streaming.destinations = DESTINATIONS;
  const soundsOf = () =>
    connections.map(({ senders }) =>
      senders.map(({ track }) => track).find(({ kind }) => kind !== 'video'),
    );
  return { streaming, holds, sound, soundsOf, ...live };
};

const isEnded = ({ workers, tracks }) =>
  workers.length === 1 && workers[0].isEnded && tracks[0].isStopped;

test('going live sends one filled sound to all destinations', async (t) => {
  const setup = await createStreaming(t);
  const { streaming, holds, sound, soundsOf, workers, tracks } = setup;
  await streaming.goLive();
  await flush();
  assert.deepEqual([...holds], ['stream']);
  assert.equal(tracks.length, 1);
  assert.deepEqual(soundsOf(), [tracks[0], tracks[0]]);
  assert.ok(!isEnded(setup));
  tracks[0].kind = 'audio';
  workers[0].onmessage();
  await flush();
  assert.deepEqual(soundsOf(), [sound, sound]);
  await streaming.stop();
});

test('the live sound ends with the stream', async (t) => {
  const setup = await createStreaming(t);
  const { streaming, holds, workers } = setup;
  await streaming.goLive();
  await streaming.stop();
  assert.ok(isEnded(setup));
  assert.equal(holds.size, 0);
  await streaming.goLive();
  assert.equal(workers.length, 2);
  assert.ok(!workers[1].isEnded);
  streaming.dispose();
});

test('the live sound ends with the call', async (t) => {
  const setup = await createStreaming(t);
  const { streaming } = setup;
  await streaming.goLive();
  streaming.dispose();
  assert.ok(isEnded(setup));
});
